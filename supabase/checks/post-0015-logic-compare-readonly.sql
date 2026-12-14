-- READ-ONLY formal comparison of production create_invoice against the tested 0015 body.
-- Method: split the stored body into lines, trim leading and trailing spaces/tabs on each line,
-- drop blank lines, then hash the result. Indentation is ignored. Every other character,
-- including comments, string literals and spacing inside lines, is compared.
-- Expected: norm_md5 = 2fbd9a3976ae52314daf7c767295a5da, norm_lines = 51.
begin transaction read only;
with s as (
  select n, regexp_replace(x, '^\s+|\s+$', '', 'g') as l
  from regexp_split_to_table((select prosrc from pg_proc where proname='create_invoice' and pronamespace='public'::regnamespace), E'\n') with ordinality as t(x, n)
),
f as (select n, l from s where l <> '' order by n)
select
  (select md5(string_agg(l, E'\n' order by n)) from f) as norm_md5,
  (select count(*) from f) as norm_lines,
  'compare with the expected values from the release checklist' as note;
rollback;
