-- POST-APPLY VERIFICATION for migration 0015. READ-ONLY (one transaction, rolled back).
-- Expected after applying 0015 (see the expected values in the release checklist):
--   key_column 1, key_index 1, functiondef_md5 a4c9278251fe9902afcaf52ca75a5e69,
--   prosrc_md5 22b96134fc3a517a04c4e28dd528b360, prosrc_length 2083,
--   anon_exec false, auth_exec true, public_exec false. Row counts: same as the backup, or higher from real activity.
begin transaction read only;
select
  (select count(*) from information_schema.columns where table_schema='public' and table_name='invoices' and column_name='client_request_id') as key_column,
  (select count(*) from pg_indexes where schemaname='public' and indexname='invoices_user_client_request_key') as key_index,
  md5(pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure)) as functiondef_md5,
  (select md5(prosrc) from pg_proc where proname='create_invoice' and pronamespace='public'::regnamespace) as prosrc_md5,
  (select length(prosrc) from pg_proc where proname='create_invoice' and pronamespace='public'::regnamespace) as prosrc_length,
  has_function_privilege('anon','public.create_invoice(jsonb,jsonb)','execute') as anon_exec,
  has_function_privilege('authenticated','public.create_invoice(jsonb,jsonb)','execute') as auth_exec,
  has_function_privilege('public','public.create_invoice(jsonb,jsonb)','execute') as public_exec,
  (select count(*) from public.invoices) as invoices,
  (select count(*) from public.line_items) as line_items,
  (select count(*) from public.profiles) as profiles,
  (select count(*) from public.invoices where client_request_id is not null) as keyed_invoices;
rollback;
