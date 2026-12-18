-- Restrict create_invoice so only signed-in users can run it.
-- Supabase grants EXECUTE on new public functions to anon by default, and to PUBLIC.
-- create_invoice already rejects calls with no auth.uid(), so this is defence in depth:
-- an anonymous caller is now stopped by the permission check before the function runs.
-- Application behaviour is unchanged: the app calls this with a signed-in user session.
--
-- Not applied to production. Apply only after the owner approves a production migration.

revoke all on function public.create_invoice(jsonb, jsonb) from public;
revoke all on function public.create_invoice(jsonb, jsonb) from anon;
grant execute on function public.create_invoice(jsonb, jsonb) to authenticated;
grant execute on function public.create_invoice(jsonb, jsonb) to service_role;
