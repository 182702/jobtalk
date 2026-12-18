-- READ-ONLY. Retrieves the production create_invoice definition in parts (for review), plus its
-- index definition and security settings. One transaction, rolled back. Nothing is written.
begin transaction read only;
with b as (select pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure) as body)
select 'function part ' || part as item, substr(body, (part-1)*2000+1, 2000) as value
from b, generate_series(1, ceil(length(body)/2000.0)::int) as part
union all
select 'index definition', indexdef from pg_indexes where schemaname='public' and indexname='invoices_user_client_request_key'
union all
select 'security definer', prosecdef::text from pg_proc where proname='create_invoice' and pronamespace='public'::regnamespace
union all
select 'function settings', coalesce(array_to_string(proconfig, ', '), 'none') from pg_proc where proname='create_invoice' and pronamespace='public'::regnamespace
union all
select 'volatility', provolatile::text from pg_proc where proname='create_invoice' and pronamespace='public'::regnamespace
union all
select 'owner', pg_get_userbyid(proowner) from pg_proc where proname='create_invoice' and pronamespace='public'::regnamespace
order by 1;
rollback;
