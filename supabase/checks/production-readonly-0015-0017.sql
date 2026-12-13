-- READ-ONLY production checks for migrations 0015, 0016 and 0017.
-- Paste into the Supabase SQL editor for the VoiceBill Pro production project, one block at a time.
-- Every statement is a SELECT. Nothing here writes, locks for writes, or changes grants.
-- Send back only the true/false values, counts and md5 values. Never send customer names,
-- emails, keys or passwords.
--
-- Expected BEFORE applying anything (today):
--   P2: column_present = 0, index_present = 0
--   P3: remember_prices_exists = 0
--   P4: create_invoice_key_logic = false, create_invoice_md5 = 5e87220e2496b0007b14c86272ded56c
--   P5: anon_can_execute = true
-- Expected AFTER 0015, 0016, 0017 (for comparison; see the rehearsal results):
--   create_invoice_md5 = a4c9278251fe9902afcaf52ca75a5e69
--   anon_can_execute = false, authenticated_can_execute = true

-- P1. Which project and server version? (database name and version only)
select current_database() as database_name, version() as server_version, now() as checked_at;

-- P2. Migration 0015 markers.
select
  (select count(*) from information_schema.columns
     where table_schema='public' and table_name='invoices' and column_name='client_request_id') as column_present,
  (select count(*) from pg_indexes
     where schemaname='public' and indexname='invoices_user_client_request_key') as index_present;

-- P3. Migration 0016 markers.
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname='public' and p.proname='remember_prices') as remember_prices_exists,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname='public' and p.proname='remember_prices' and p.prosecdef) as remember_prices_is_definer,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname='public' and p.proname='remember_prices'
       and pg_get_functiondef(p.oid) like '%pg_advisory_xact_lock%') as remember_prices_has_lock;

-- P4. create_invoice definition. md5 values are compared with the expected values above.
select
  pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure) like '%client_request_id%' as create_invoice_key_logic,
  md5(pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure)) as create_invoice_md5;

-- P5. Who may execute create_invoice (migration 0017). Uses has_function_privilege, which is reliable.
select
  has_function_privilege('anon', 'public.create_invoice(jsonb,jsonb)', 'execute') as anon_can_execute,
  has_function_privilege('authenticated', 'public.create_invoice(jsonb,jsonb)', 'execute') as authenticated_can_execute,
  has_function_privilege('public', 'public.create_invoice(jsonb,jsonb)', 'execute') as public_can_execute;

-- P6. Who may execute remember_prices (migration 0016). Expected: anon false, authenticated true.
select
  has_function_privilege('anon', 'public.remember_prices(jsonb)', 'execute') as anon_can_execute,
  has_function_privilege('authenticated', 'public.remember_prices(jsonb)', 'execute') as authenticated_can_execute,
  has_function_privilege('public', 'public.remember_prices(jsonb)', 'execute') as public_can_execute;

-- P7. Row security is on for the tables the new code touches. Expected: all true.
select relname, relrowsecurity as rls_on
from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('invoices','line_items','profiles','price_list')
order by relname;

-- P8. Row counts to compare before and after. Write the numbers down.
select
  (select count(*) from public.invoices) as invoices,
  (select count(*) from public.line_items) as line_items,
  (select count(*) from public.profiles) as profiles,
  (select count(*) from public.price_list) as price_list;

-- P9. Duplicate-key safety: any repeated request key per account? Expected: 0 after 0015.
select count(*) as duplicate_request_keys
from (
  select user_id, client_request_id
  from public.invoices
  where client_request_id is not null
  group by user_id, client_request_id
  having count(*) > 1
) d;
