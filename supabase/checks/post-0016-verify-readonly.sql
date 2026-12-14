-- READ-ONLY verification after migration 0016 (remember_prices). One transaction, rolled back.
-- Expected: function_present 1; security_definer false; advisory lock present (true);
-- anon_exec false; auth_exec true; public_exec false; norm_md5 d688144ce0ed1074eb81daec0f2db8c9; norm_lines 33.
begin transaction read only;
with rp as (select to_regprocedure('public.remember_prices(jsonb)') as f),
s as (select n, regexp_replace(x, '^\s+|\s+$', '', 'g') as l
      from regexp_split_to_table((select prosrc from pg_proc where proname='remember_prices' and pronamespace='public'::regnamespace), E'\n') with ordinality as t(x, n)),
f2 as (select n, l from s where l <> '' order by n)
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='remember_prices') as function_present,
  (select p.prosecdef from pg_proc p where p.oid = (select f from rp)) as security_definer,
  (select pg_get_functiondef(p.oid) like '%pg_advisory_xact_lock%' from pg_proc p where p.oid = (select f from rp)) as advisory_lock,
  has_function_privilege('anon', (select f from rp), 'execute') as anon_exec,
  has_function_privilege('authenticated', (select f from rp), 'execute') as auth_exec,
  has_function_privilege('public', (select f from rp), 'execute') as public_exec,
  (select md5(string_agg(l, E'\n' order by n)) from f2) as norm_md5,
  (select count(*) from f2) as norm_lines,
  (select count(*) from public.invoices) as invoices,
  (select count(*) from public.line_items) as line_items,
  (select count(*) from public.profiles) as profiles;
rollback;
