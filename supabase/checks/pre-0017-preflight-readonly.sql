-- READ-ONLY preflight before migration 0017 (restrict create_invoice EXECUTE). One transaction, rolled back.
-- Purpose: check whether anon can still execute create_invoice on production before 0017 is applied.
-- Migration 0001 already revoked execute from public and anon, so 0017 may change nothing on production.
-- Read the result row, then decide whether 0017 is needed at all.
begin transaction read only;
with cf as (select to_regprocedure('public.create_invoice(jsonb,jsonb)') as f)
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='create_invoice') as create_invoice_count,
  coalesce((select has_function_privilege('anon', f, 'execute')::text from cf), 'absent') as ci_anon_exec,
  coalesce((select has_function_privilege('public', f, 'execute')::text from cf), 'absent') as ci_public_exec,
  coalesce((select has_function_privilege('authenticated', f, 'execute')::text from cf), 'absent') as ci_auth_exec,
  coalesce((select has_function_privilege('service_role', f, 'execute')::text from cf), 'absent') as ci_service_exec,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='remember_prices') as remember_prices_count,
  (select count(*) from public.invoices) as invoices,
  (select count(*) from public.line_items) as line_items,
  (select count(*) from public.profiles) as profiles,
  (select count(*) from public.price_list) as price_list_rows;
rollback;
