-- Rehearsal checks for migration 0016 (remember_prices). Run ONLY on an isolated copy.
-- Expected output: every line ends in PASS. A FAIL or an unexpected error stops the run.
\set ON_ERROR_STOP 1
delete from price_list where user_id in ('c3f4523d-838a-483d-8c60-3acac66d02c0','3edc1795-ade2-4690-97b3-a717158a47b5');

-- C1: saves use the server-computed key, not the client's name_key.
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3f4523d-838a-483d-8c60-3acac66d02c0","role":"authenticated"}', true);
select remember_prices('[{"name":"  Shutoff   VALVE ","name_key":"client-chosen-key","rate_cents":1200},{"name":"Wax ring","rate_cents":500}]'::jsonb);
reset role;
commit;
select 'C1 server computes key and saves 2 rows: ' || case when (select count(*) from price_list where user_id='c3f4523d-838a-483d-8c60-3acac66d02c0' and name_key in ('shutoff valve','wax ring'))=2 and not exists (select 1 from price_list where name_key='client-chosen-key') then 'PASS' else 'FAIL' end;

-- C2: user B's call only writes B's rows; A's rate is unchanged.
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"3edc1795-ade2-4690-97b3-a717158a47b5","role":"authenticated"}', true);
select remember_prices('[{"name":"Shutoff valve","rate_cents":9999}]'::jsonb);
reset role;
commit;
select 'C2 A rate unchanged at 1200: ' || case when (select rate_cents from price_list where user_id='c3f4523d-838a-483d-8c60-3acac66d02c0' and name_key='shutoff valve')=1200 then 'PASS' else 'FAIL' end;
select 'C2 B got its own row at 9999: ' || case when (select count(*) from price_list where user_id='3edc1795-ade2-4690-97b3-a717158a47b5' and rate_cents=9999)=1 then 'PASS' else 'FAIL' end;

-- C3: anon may not execute (permission denied).
do $$ begin
  set local role anon;
  perform remember_prices('[]'::jsonb);
  raise exception 'C3 FAIL: anon was allowed';
exception when insufficient_privilege then
  reset role;
  raise notice 'C3 anon denied: PASS';
end $$;

-- C4: payload over 150 rows is rejected.
do $$ declare big jsonb := (select jsonb_agg(jsonb_build_object('name','n'||g,'rate_cents',100)) from generate_series(1,151) g); begin
  set local role authenticated;
  perform set_config('request.jwt.claims', '{"sub":"c3f4523d-838a-483d-8c60-3acac66d02c0","role":"authenticated"}', true);
  perform remember_prices(big);
  raise exception 'C4 FAIL: oversize accepted';
exception when sqlstate '22023' then
  reset role;
  raise notice 'C4 oversize rejected: PASS';
end $$;

-- C5: zero rates and blank names are skipped; duplicate keys in one call do not error.
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3f4523d-838a-483d-8c60-3acac66d02c0","role":"authenticated"}', true);
select remember_prices('[{"name":"Zero","rate_cents":0},{"name":"   ","rate_cents":500},{"name":"Dup","rate_cents":700},{"name":"dup","rate_cents":800}]'::jsonb);
reset role;
commit;
select 'C5 zero and blank skipped, one Dup row: ' || case when (select count(*) from price_list where user_id='c3f4523d-838a-483d-8c60-3acac66d02c0' and name_key in ('zero'))=0 and (select count(*) from price_list where user_id='c3f4523d-838a-483d-8c60-3acac66d02c0' and name_key='dup')=1 then 'PASS' else 'FAIL' end;

-- C6: duplicate names with different prices: the LAST valid entry in the submitted list wins.
-- The trailing zero-rate entry is invalid, so it must not replace the last valid price (400).
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3f4523d-838a-483d-8c60-3acac66d02c0","role":"authenticated"}', true);
select remember_prices('[{"name":"Tie","rate_cents":100},{"name":"TIE","rate_cents":200},{"name":"tie ","rate_cents":300},{"name":"Tie","rate_cents":400},{"name":"Tie","rate_cents":0}]'::jsonb);
reset role;
commit;
select 'C6a last valid (400) wins, name from that entry: ' || case when (select rate_cents from price_list where user_id='c3f4523d-838a-483d-8c60-3acac66d02c0' and name_key='tie')=400 and (select count(*) from price_list where user_id='c3f4523d-838a-483d-8c60-3acac66d02c0' and name_key='tie')=1 then 'PASS' else 'FAIL' end;

-- C6b: reversing the submitted order changes the winner to the new last valid entry (100).
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3f4523d-838a-483d-8c60-3acac66d02c0","role":"authenticated"}', true);
select remember_prices('[{"name":"Tie","rate_cents":400},{"name":"TIE","rate_cents":300},{"name":"tie ","rate_cents":200},{"name":"Tie","rate_cents":100}]'::jsonb);
reset role;
commit;
select 'C6b reversed order: last valid (100) wins: ' || case when (select rate_cents from price_list where user_id='c3f4523d-838a-483d-8c60-3acac66d02c0' and name_key='tie')=100 then 'PASS' else 'FAIL' end;
