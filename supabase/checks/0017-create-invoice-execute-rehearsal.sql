-- Rehearsal for migration 0017. Run ONLY on an isolated copy after 0015 is applied.
-- Run this file BEFORE applying 0017 to see the baseline, then AFTER.
\set ON_ERROR_STOP 1
select 'anon can execute create_invoice: ' || has_function_privilege('anon','public.create_invoice(jsonb,jsonb)','execute') as state;

-- A. Anonymous caller. Use SET ROLE (not SET LOCAL, which needs a transaction).
set role anon;
do $$ begin
  perform public.create_invoice('{"subtotal_cents":100,"tax_rate_bps":0,"tax_cents":0,"total_cents":100}'::jsonb, '[]'::jsonb);
  raise exception 'A FAIL: anon call reached the function';
exception
  when insufficient_privilege then raise notice 'A anon refused by permission check: PASS';
  when others then
    if sqlerrm = 'A FAIL: anon call reached the function' then raise; end if;
    raise notice 'A anon refused, reached function: % : %', sqlstate, sqlerrm;
end $$;
reset role;

-- B. Signed-in user still works, inside a rolled-back transaction.
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3f4523d-838a-483d-8c60-3acac66d02c0","role":"authenticated"}', true);
select 'B signed-in create returns an id: ' || case when public.create_invoice('{"customer_name":"Rehearsal","subtotal_cents":100,"tax_rate_bps":0,"tax_cents":0,"total_cents":100}'::jsonb, '[{"description":"x","quantity":1,"rate_cents":100}]'::jsonb) is not null then 'PASS' else 'FAIL' end;
rollback;
