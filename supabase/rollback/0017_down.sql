-- ROLLBACK for migration 0017. NOT applied anywhere. Restores the Supabase default grants on
-- create_invoice (anon, authenticated, service_role). Use only if 0017 must be undone.
grant execute on function public.create_invoice(jsonb, jsonb) to anon, authenticated, service_role;
