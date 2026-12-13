-- READ-ONLY production checks for migration 0015. Paste into the Supabase SQL editor for the
-- VoiceBill Pro project. Every statement is a SELECT. Nothing here changes data.
-- Run each numbered block separately and write down the result.

-- C1. Is this the expected project? (Shows the database name only.)
select current_database() as database_name, now() as checked_at;

-- C2. Migration 0015 not yet applied? Expected: column_present = 0 and index_present = 0 before deploy.
select
  (select count(*) from information_schema.columns
     where table_schema='public' and table_name='invoices' and column_name='client_request_id') as column_present,
  (select count(*) from pg_indexes
     where schemaname='public' and indexname='invoices_user_client_request_key') as index_present;

-- C3. Migration 0011 status. Expected today: invoice_payments_table = null (intentionally absent).
select to_regclass('public.invoice_payments') as invoice_payments_table;

-- C4. create_invoice matches migration 0002 (no client_request_id in it yet). Expected: has_key_logic = false.
select (pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure) like '%client_request_id%') as has_key_logic;

-- C5. Row counts to compare after deploy. Write these numbers down.
select
  (select count(*) from public.invoices) as invoices,
  (select count(*) from public.line_items) as line_items,
  (select count(*) from public.profiles) as profiles,
  (select count(*) from public.subscriptions) as subscriptions;

-- C6. Row security is on for the tables that hold customer and account data. Expected: all true.
select relname, relrowsecurity as rls_on
from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('invoices','line_items','profiles','subscriptions')
order by relname;

-- C7. Policies on invoices (owner read/update/delete). Note the names and commands.
select policyname, cmd
from pg_policies
where schemaname='public' and tablename='invoices'
order by policyname;

-- C8. Who may execute create_invoice. Note the roles listed.
select grantee, privilege_type
from information_schema.routine_privileges
where routine_schema='public' and routine_name='create_invoice';

-- C9. Stripe-related and subscription tables are present (values are NOT shown here).
select table_name
from information_schema.tables
where table_schema='public' and table_name in ('subscriptions','profiles')
order by table_name;
