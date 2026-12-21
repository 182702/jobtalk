-- READ-ONLY verification AFTER migration 0018 (job costs) is applied to PRODUCTION.
-- Run in the Supabase SQL editor, one block at a time. Every statement is a SELECT inside a read-only
-- transaction that ends with ROLLBACK. Nothing writes, grants, or changes production.
-- Send back only the values and PASS/FAIL rows. Never send customer data, emails, keys or passwords.
--
-- Expected immediately after 0018, before any contractor uses the feature:
--   V2: every table row present, rls_on = true
--   V3: anon and public have no privileges; authenticated has select, insert, update, delete
--   V4: exactly one policy per table, plus three storage.objects policies for receipts
--   V5: bucket public = false, file_size_limit = 2097152, three allowed mime types
--   V6: job_expenses = 0, job_receipts = 0, receipts objects = 0 (nothing uploaded yet)
--   V7: create_invoice md5 equals the value recorded in production-state-reconcile R3 (unchanged by 0018)
--   V8: invoices, line_items, profiles and price_list counts equal the baseline plus real activity only

begin read only;

-- V1. Database name and server version (names only).
select current_database() as database_name, version() as server_version, now() as checked_at;

-- V2. Tables exist with row level security enabled.
select c.relname as table_name,
       c.relrowsecurity as rls_on,
       case when c.relrowsecurity and c.relname in ('contractor_cost_settings','job_expenses','job_receipts') then 'PASS' else 'FAIL' end as result
from pg_class c
where c.relnamespace = 'public'::regnamespace
  and c.relname in ('contractor_cost_settings','job_expenses','job_receipts')
order by c.relname;

-- V3. Privileges on the new tables. anon and public must be false. authenticated must be true for all four.
select t.table_name,
  has_table_privilege('anon', 'public.' || t.table_name, 'select') as anon_select,
  has_table_privilege('anon', 'public.' || t.table_name, 'insert') as anon_insert,
  has_table_privilege('public', 'public.' || t.table_name, 'select') as public_select,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'select') as auth_select,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'insert') as auth_insert,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'update') as auth_update,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'delete') as auth_delete,
  (not has_table_privilege('anon', 'public.' || t.table_name, 'select')
   and not has_table_privilege('anon', 'public.' || t.table_name, 'insert')
   and not has_table_privilege('public', 'public.' || t.table_name, 'select')
   and has_table_privilege('authenticated', 'public.' || t.table_name, 'select')) as result_pass
from (values ('contractor_cost_settings'), ('job_expenses'), ('job_receipts')) as t(table_name);

-- V4. Policies. Expected: one per table for the owner, and three receipts policies on storage.objects.
select tablename as table_or_schema, policyname, cmd, roles::text
from pg_policies
where (schemaname = 'public' and tablename in ('contractor_cost_settings','job_expenses','job_receipts'))
   or (schemaname = 'storage' and tablename = 'objects' and policyname like 'receipts:%')
order by 1, 2;

-- V5. Receipts bucket configuration. Expected: public false, limit 2097152, three mime types.
select id, public, file_size_limit, allowed_mime_types,
  (public = false and file_size_limit = 2097152
   and allowed_mime_types @> array['image/jpeg','image/png','image/webp']) as result_pass
from storage.buckets
where id = 'receipts';

-- V6. Counts that must be zero immediately after apply.
select
  (select count(*) from public.job_expenses) as job_expenses_rows,
  (select count(*) from public.job_receipts) as job_receipts_rows,
  (select count(*) from public.contractor_cost_settings) as cost_settings_rows,
  (select count(*) from storage.objects where bucket_id = 'receipts') as receipt_objects;

-- V7. create_invoice must be unchanged by 0018. Compare with R3 from production-state-reconcile-readonly.sql.
select md5(pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure)) as create_invoice_functiondef_md5;

-- V8. Existing row counts. Compare with the baseline taken before apply, plus real activity only.
select
  (select count(*) from public.invoices) as invoices,
  (select count(*) from public.line_items) as line_items,
  (select count(*) from public.profiles) as profiles,
  (select count(*) from public.price_list) as price_list;

-- V9. Existing public tables still have RLS on (no change expected).
select relname, relrowsecurity as rls_on
from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('invoices','line_items','profiles','price_list','signatures')
order by relname;

rollback;
