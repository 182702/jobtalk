-- READ-ONLY reconciliation of production migration state before any 0018 step.
-- Paste into the Supabase SQL editor for PRODUCTION, one block at a time. Every statement is a SELECT
-- inside a read-only transaction that ends with ROLLBACK. Nothing writes, grants, or locks for writes.
-- Send back only the true/false values, counts, md5 values and grant text. Never send customer data or keys.

begin read only;

-- R1. Database and server version (names only).
select current_database() as database_name, version() as server_version, now() as checked_at;

-- R2. Migration 0015 markers (request keys). Expected after 0015: column_present = 1, index_present = 1.
select
  (select count(*) from information_schema.columns
     where table_schema = 'public' and table_name = 'invoices' and column_name = 'client_request_id') as column_present,
  (select count(*) from pg_indexes
     where schemaname = 'public' and indexname = 'invoices_user_client_request_key') as index_present;

-- R3. create_invoice body. The rehearsed post-0015 body has md5 a4c9278251fe9902afcaf52ca75a5e69.
-- A different md5 means production is not the rehearsed version and must be investigated before 0018.
select
  md5(pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure)) as create_invoice_functiondef_md5,
  (select prosecdef from pg_proc where oid = 'public.create_invoice(jsonb,jsonb)'::regprocedure) as create_invoice_security_definer,
  pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure) like '%client_request_id%' as has_request_key_logic;

-- R4. Migration 0016 markers (remember_prices). Expected: exists 1, security definer false, advisory lock true.
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'remember_prices') as remember_prices_exists,
  (select p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'remember_prices') as remember_prices_security_definer,
  (select pg_get_functiondef(p.oid) like '%pg_advisory_xact_lock%' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'remember_prices') as remember_prices_has_lock;

-- R5. Who may execute each function (has_function_privilege is authoritative).
select
  'create_invoice' as fn,
  has_function_privilege('anon', 'public.create_invoice(jsonb,jsonb)', 'execute') as anon_can_execute,
  has_function_privilege('authenticated', 'public.create_invoice(jsonb,jsonb)', 'execute') as authenticated_can_execute,
  has_function_privilege('public', 'public.create_invoice(jsonb,jsonb)', 'execute') as public_can_execute
union all
select
  'remember_prices',
  has_function_privilege('anon', 'public.remember_prices(jsonb)', 'execute'),
  has_function_privilege('authenticated', 'public.remember_prices(jsonb)', 'execute'),
  has_function_privilege('public', 'public.remember_prices(jsonb)', 'execute');

-- R6. Raw grant list for create_invoice (role names and privilege letters only).
-- Migration 0017 adds an explicit service_role grant and removes PUBLIC. anon was already false from 0001,
-- so anon = false does NOT prove 0017 was applied. This list is the evidence.
select p.proacl::text as create_invoice_acl
from pg_proc p where p.oid = 'public.create_invoice(jsonb,jsonb)'::regprocedure;

-- R7. Job-cost tables and receipts bucket must still be ABSENT before 0018.
select
  (to_regclass('public.job_expenses') is null) as job_expenses_absent,
  (to_regclass('public.job_receipts') is null) as job_receipts_absent,
  (to_regclass('public.contractor_cost_settings') is null) as contractor_cost_settings_absent,
  (not exists (select 1 from storage.buckets where id = 'receipts')) as receipts_bucket_absent;

-- R8. Migration history, if the Supabase CLI history table exists. Returns no rows if it does not.
-- If the table is present, run this separate statement and report the version column only:
--   select version from supabase_migrations.schema_migrations order by version;
select to_regclass('supabase_migrations.schema_migrations') as migration_history_table;

-- R9. Row counts to compare before and after 0018. Write the numbers down.
select
  (select count(*) from public.invoices) as invoices,
  (select count(*) from public.line_items) as line_items,
  (select count(*) from public.profiles) as profiles,
  (select count(*) from public.price_list) as price_list;

rollback;
