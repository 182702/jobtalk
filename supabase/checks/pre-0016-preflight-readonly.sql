-- READ-ONLY preflight before migration 0016 (remember_prices). One transaction, rolled back.
-- Expected on production BEFORE 0016: function_present 0; anon/authenticated/public show 'absent';
-- 0015 still in place (key_column 1, key_index 1, logic check passed).
begin transaction read only;
with rp as (select to_regprocedure('public.remember_prices(jsonb)') as f)
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='remember_prices') as function_present,
  coalesce((select has_function_privilege('anon', f, 'execute')::text from rp), 'absent') as rp_anon_exec,
  coalesce((select has_function_privilege('authenticated', f, 'execute')::text from rp), 'absent') as rp_auth_exec,
  (select count(*) from information_schema.columns where table_schema='public' and table_name='invoices' and column_name='client_request_id') as key_column_0015,
  (select count(*) from pg_indexes where schemaname='public' and indexname='invoices_user_client_request_key') as key_index_0015,
  (select count(*) from public.price_list) as price_list_rows,
  (select count(*) from public.invoices) as invoices,
  (select count(*) from public.profiles) as profiles;
rollback;
