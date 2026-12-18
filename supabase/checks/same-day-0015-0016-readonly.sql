-- SAME-DAY READ-ONLY CHECK for migrations 0015 and 0016. One transaction, rolled back. Changes nothing.
-- Each row shows PASS or FAIL. Expected values are in the release checklist.
-- Function text is compared with whitespace removed, so SQL Editor indentation does not cause FAIL.
begin transaction read only;
with s1 as (select n, regexp_replace(x, '^\s+|\s+$', '', 'g') as l
            from regexp_split_to_table((select prosrc from pg_proc where proname='create_invoice' and pronamespace='public'::regnamespace), E'\n') with ordinality as t(x, n)),
f1 as (select n, l from s1 where l <> '' order by n),
fp1 as (select md5(string_agg(l, E'\n' order by n)) as m, count(*) as c from f1),
s2 as (select n, regexp_replace(x, '^\s+|\s+$', '', 'g') as l
            from regexp_split_to_table((select prosrc from pg_proc where proname='remember_prices' and pronamespace='public'::regnamespace), E'\n') with ordinality as t(x, n)),
f2 as (select n, l from s2 where l <> '' order by n),
fp2 as (select md5(string_agg(l, E'\n' order by n)) as m, count(*) as c from f2),
m as (
  select
    (select count(*) from information_schema.columns where table_schema='public' and table_name='invoices' and column_name='client_request_id') as key_col,
    (select count(*) from pg_indexes where schemaname='public' and indexname='invoices_user_client_request_key' and indexdef like 'CREATE UNIQUE INDEX%' and indexdef like '%(user_id, client_request_id)%' and indexdef like '%WHERE (client_request_id IS NOT NULL)%') as key_idx,
    (select count(*) from (select user_id, client_request_id from public.invoices where client_request_id is not null group by user_id, client_request_id having count(*) > 1) d) as dup_keys,
    (select count(*) from public.invoices where client_request_id is not null) as keyed_invoices,
    fp1.m as ci_md5, fp1.c as ci_lines,
    (select p.prosecdef from pg_proc p where p.oid = to_regprocedure('public.create_invoice(jsonb,jsonb)')) as ci_definer,
    has_function_privilege('anon', to_regprocedure('public.create_invoice(jsonb,jsonb)'), 'execute') as ci_anon,
    has_function_privilege('authenticated', to_regprocedure('public.create_invoice(jsonb,jsonb)'), 'execute') as ci_auth,
    has_function_privilege('public', to_regprocedure('public.create_invoice(jsonb,jsonb)'), 'execute') as ci_public,
    (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='remember_prices') as rp_count,
    fp2.m as rp_md5, fp2.c as rp_lines,
    (select p.prosecdef from pg_proc p where p.oid = to_regprocedure('public.remember_prices(jsonb)')) as rp_definer,
    has_function_privilege('anon', to_regprocedure('public.remember_prices(jsonb)'), 'execute') as rp_anon,
    has_function_privilege('authenticated', to_regprocedure('public.remember_prices(jsonb)'), 'execute') as rp_auth,
    has_function_privilege('public', to_regprocedure('public.remember_prices(jsonb)'), 'execute') as rp_public,
    pg_get_functiondef(to_regprocedure('public.remember_prices(jsonb)')::oid) like '%pg_advisory_xact_lock%' as rp_lock,
    to_regclass('public.invoice_payments') is null as no_invoice_payments,
    (select count(*) from public.invoices) as invoices,
    (select count(*) from public.line_items) as line_items,
    (select count(*) from public.profiles) as profiles,
    (select count(*) from public.price_list) as price_list
  from fp1, fp2
),
c as (
  select 1 as num, '0015 key column exists' as name, m.key_col = 1 as ok, m.key_col::text as val from m
  union all select 2, '0015 unique partial key index exists', m.key_idx = 1, m.key_idx::text from m
  union all select 3, '0015 no duplicate request keys', m.dup_keys = 0, m.dup_keys::text || ' duplicate groups' from m
  union all select 4, '0015 create_invoice logic fingerprint', m.ci_md5 = '2fbd9a3976ae52314daf7c767295a5da' and m.ci_lines = 51, m.ci_lines::text || ' lines' from m
  union all select 5, '0015 create_invoice is security definer', m.ci_definer = true, m.ci_definer::text from m
  union all select 6, '0015 create_invoice anon execute off', m.ci_anon = false, m.ci_anon::text from m
  union all select 7, '0015 create_invoice PUBLIC execute off', m.ci_public = false, m.ci_public::text from m
  union all select 8, '0015 create_invoice authenticated execute on', m.ci_auth = true, m.ci_auth::text from m
  union all select 9, '0016 remember_prices exists once', m.rp_count = 1, m.rp_count::text from m
  union all select 10, '0016 remember_prices logic fingerprint', m.rp_md5 = '36b3097fd0415d23dce267c381e8bd9b' and m.rp_lines = 46, m.rp_lines::text || ' lines' from m
  union all select 11, '0016 remember_prices is security invoker', m.rp_definer = false, m.rp_definer::text from m
  union all select 12, '0016 remember_prices advisory lock present', m.rp_lock = true, m.rp_lock::text from m
  union all select 13, '0016 remember_prices anon execute off', m.rp_anon = false, m.rp_anon::text from m
  union all select 14, '0016 remember_prices PUBLIC execute off', m.rp_public = false, m.rp_public::text from m
  union all select 15, '0016 remember_prices authenticated execute on', m.rp_auth = true, m.rp_auth::text from m
  union all select 16, '0011 invoice_payments absent (by design)', m.no_invoice_payments = true, m.no_invoice_payments::text from m
  union all select 17, 'rows: invoices at least 4', m.invoices >= 4, m.invoices::text from m
  union all select 18, 'rows: line_items at least 12', m.line_items >= 12, m.line_items::text from m
  union all select 19, 'rows: profiles at least 17', m.profiles >= 17, m.profiles::text from m
  union all select 20, 'rows: price_list at least 12', m.price_list >= 12, m.price_list::text from m
)
select num, name, case when ok is true then 'PASS' else 'FAIL' end as result, val from c order by num;
rollback;
