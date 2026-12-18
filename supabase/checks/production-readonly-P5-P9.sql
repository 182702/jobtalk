-- READ-ONLY production checks P5-P9 in ONE query. Every statement is a SELECT, inside a
-- read-only transaction. Result: two columns (check, value). Nothing here writes or changes grants.
-- Send back the value column only. No customer names, emails, keys or passwords are read.
begin transaction read only;
with
fn as (select to_regprocedure('public.create_invoice(jsonb,jsonb)') as f),
rp as (select to_regprocedure('public.remember_prices(jsonb)') as f)
select 'P5 create_invoice exists' as "check", coalesce((select f is not null from fn)::text, 'absent') as value
union all select 'P5 anon can execute', coalesce((select has_function_privilege('anon', f, 'execute') from fn)::text, 'absent')
union all select 'P5 authenticated can execute', coalesce((select has_function_privilege('authenticated', f, 'execute') from fn)::text, 'absent')
union all select 'P5 PUBLIC can execute', coalesce((select has_function_privilege('public', f, 'execute') from fn)::text, 'absent')
union all select 'P6 remember_prices exists', coalesce((select f is not null from rp)::text, 'absent')
union all select 'P6 anon can execute', coalesce((select has_function_privilege('anon', f, 'execute') from rp)::text, 'absent')
union all select 'P6 authenticated can execute', coalesce((select has_function_privilege('authenticated', f, 'execute') from rp)::text, 'absent')
union all select 'P7 RLS invoices', coalesce((select relrowsecurity::text from pg_class where oid = to_regclass('public.invoices')), 'table absent')
union all select 'P7 RLS line_items', coalesce((select relrowsecurity::text from pg_class where oid = to_regclass('public.line_items')), 'table absent')
union all select 'P7 RLS profiles', coalesce((select relrowsecurity::text from pg_class where oid = to_regclass('public.profiles')), 'table absent')
union all select 'P7 RLS price_list', coalesce((select relrowsecurity::text from pg_class where oid = to_regclass('public.price_list')), 'table absent')
union all select 'P8 invoices rows', (select count(*)::text from public.invoices)
union all select 'P8 line_items rows', (select count(*)::text from public.line_items)
union all select 'P8 profiles rows', (select count(*)::text from public.profiles)
union all select 'P8 price_list rows', (select count(*)::text from public.price_list)
union all select 'P9 invoices with a request key', (select count(*)::text from public.invoices i where to_jsonb(i)->>'client_request_id' is not null)
union all select 'P9 duplicate request keys', coalesce((select count(*)::text from (
    select user_id, to_jsonb(i)->>'client_request_id' as k from public.invoices i
  ) x where k is not null group by user_id, k having count(*) > 1), '0')
;
rollback;
