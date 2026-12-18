-- PRODUCTION READINESS CHECKS (read-only). For the VoiceBill Pro project's SQL editor.
-- Every statement is a SELECT. Nothing here writes, locks for writes, or changes grants.
-- Run each numbered block separately. Record the outputs. Send only counts, true/false and
-- the md5 values. Do not send any customer names, emails, keys or passwords.
--
-- Reference values (from the local rehearsal, for comparison):
--   create_invoice md5 BEFORE 0015 (0002 body) : 5e87220e2496b0007b14c86272ded56c
--   create_invoice md5 AFTER 0015              : a4c9278251fe9902afcaf52ca75a5e69
--   Expected BEFORE deploy: has_key_logic = false, column_present = 0, index_present = 0.

-- R1. Which project and server version is this? (database name and version only)
select current_database() as database_name, version() as server_version;

-- R2. Schema compatibility: tables the application expects to exist.
select t.table_name,
       (t.table_name is not null) as present
from (values ('profiles'),('invoices'),('line_items'),('subscriptions'),('usage'),
             ('ai_requests'),('demo_requests'),('feedback'),('invoice_signatures'),
             ('job_request_hits'),('leads'),('price_list'),('waitlist')) as t(table_name)
left join information_schema.tables it
  on it.table_schema = 'public' and it.table_name = t.table_name
order by 1;

-- R3. Migration state markers. Expected: invoice_payments absent (0011 not applied),
--     client_request_id column and index absent until 0015 is applied.
select
  to_regclass('public.invoice_payments') is not null as invoice_payments_present,
  (select count(*) from information_schema.columns
     where table_schema='public' and table_name='invoices' and column_name='client_request_id') as client_request_id_column,
  (select count(*) from pg_indexes
     where schemaname='public' and indexname='invoices_user_client_request_key') as client_request_key_index;

-- R4. create_invoice definition fingerprint (compare with the reference values above).
select md5(pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure)) as create_invoice_md5,
       pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure) like '%client_request_id%' as has_key_logic;

-- R5. create_invoice security settings. Expected: security definer = true, search_path pinned to public.
select p.proname, p.prosecdef as security_definer, p.proconfig as function_settings,
       p.proacl::text as acl
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('create_invoice','handle_new_user');

-- R6. Who may execute create_invoice. Anonymous callers are refused by the function itself,
--     but record whether anon has EXECUTE so the owner knows.
select grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public' and routine_name = 'create_invoice'
order by grantee;

-- R7. Row security is on for account data tables. Expected: all true.
select c.relname as table_name, c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('profiles','invoices','line_items','subscriptions','usage','leads','invoice_signatures')
order by 1;

-- R8. Policies on the account tables. Expected: owner-only conditions (auth.uid() = user_id or id).
select tablename, policyname, cmd, array_to_string(roles, ',') as roles, qual as using_expression
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

-- R9. Table privileges for the public-facing roles on account tables. Expected: anon has no
--     write privileges on invoices, line_items, profiles or subscriptions.
select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('invoices','line_items','profiles','subscriptions')
  and grantee in ('anon','authenticated')
group by table_name, grantee
order by 1, 2;

-- R10. Triggers. Expected: on_auth_user_created on auth.users; no unexpected triggers on public tables.
select c.relname as table_name, t.tgname as trigger_name, t.tgenabled::text as enabled
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal
  and ((n.nspname = 'public') or (n.nspname = 'auth' and c.relname = 'users'))
order by 1, 2;

-- R11. Foreign keys on public tables (count only). Expected: unchanged by 0015 (count is compared).
select count(*) as foreign_key_count
from pg_constraint
where contype = 'f' and connamespace = 'public'::regnamespace;

-- E1. Existing records: counts. Save these numbers; compare after any change.
select
  (select count(*) from public.invoices)      as invoices,
  (select count(*) from public.line_items)    as line_items,
  (select count(*) from public.profiles)      as profiles,
  (select count(*) from public.subscriptions) as subscriptions,
  (select count(*) from auth.users)           as auth_users;

-- E2. Invoice total sum and invoice-number sanity (counts only, no customer data).
select
  (select coalesce(sum(total_cents),0) from public.invoices) as invoice_total_sum_cents,
  (select count(*) from (select user_id, number from public.invoices
                         group by 1,2 having count(*) > 1) d) as duplicate_invoice_numbers,
  (select count(*) from public.invoices i left join public.profiles p on p.id = i.user_id
     where p.id is null) as invoices_without_profile;

-- E3. Subscription values fingerprint (no Stripe IDs shown, md5 only). Save the value.
select md5(string_agg(concat_ws('|', user_id, coalesce(plan,''), coalesce(status,''),
       coalesce(stripe_customer_id,''), coalesce(stripe_subscription_id,'')), E'\n' order by user_id)) as subscriptions_md5,
       count(*) as subscription_rows
from public.subscriptions;

-- E4. Orphan checks. Expected: all zero.
select
  (select count(*) from public.profiles p left join auth.users u on u.id = p.id where u.id is null) as profiles_without_auth_user,
  (select count(*) from public.subscriptions s left join public.profiles p on p.id = s.user_id where p.id is null) as subscriptions_without_profile;

-- E5. Per-account invoice counts distribution (counts only, no identities).
select count(*) as accounts_with_invoices,
       max(n) as max_invoices_per_account
from (select user_id, count(*) n from public.invoices group by user_id) x;
