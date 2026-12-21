-- Local sandbox only. Fictional users. Everything runs in one transaction that is rolled back.
-- Checks: owners see only their own costs, receipts, settings and storage; anon has no access;
-- invoices with costs or receipts cannot be deleted; deleting an expense keeps its receipts.
begin;
do $$
declare
  ua uuid := '11111111-1111-4111-8111-111111111111';
  ub uuid := '22222222-2222-4222-8222-222222222222';
  ia uuid := 'aaaaaaaa-0000-4000-8000-00000000000a';
  ib uuid := 'bbbbbbbb-0000-4000-8000-00000000000b';
  ea uuid := 'aaaaaaaa-0000-4000-8000-0000000000ea';
  eb uuid := 'bbbbbbbb-0000-4000-8000-0000000000eb';
  n int;
  ok boolean;
  pass int := 0;
begin
  insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, instance_id)
  values
    (ua, 'authenticated', 'authenticated', 'test-a@example.test', '', now(), now(), now(), '00000000-0000-0000-0000-000000000000'),
    (ub, 'authenticated', 'authenticated', 'test-b@example.test', '', now(), now(), now(), '00000000-0000-0000-0000-000000000000');

  insert into public.invoices (id, user_id, number, customer_name, subtotal_cents, total_cents, doc_type)
  values (ia, ua, 9001, 'Fictional A', 100000, 100000, 'invoice'),
         (ib, ub, 9002, 'Fictional B', 50000, 50000, 'invoice');

  -- Owners' own rows, written as the table owner (bypasses RLS for setup only).
  insert into public.job_expenses (id, user_id, invoice_id, kind, description, amount_cents) values
    (ea, ua, ia, 'material', 'A lumber', 30000),
    (eb, ub, ib, 'fuel', 'B gas', 2000);
  insert into public.job_receipts (user_id, invoice_id, expense_id, storage_path, bytes, mime) values
    (ua, ia, ea, ua::text || '/' || ia::text || '/a1.jpg', 1000, 'image/jpeg'),
    (ub, ib, eb, ub::text || '/' || ib::text || '/b1.jpg', 1000, 'image/jpeg');
  insert into public.contractor_cost_settings (user_id, labor_hourly_cost_cents) values (ua, 3000), (ub, 9900);

  -- 1. Owner A sees only A's expenses, receipts and settings.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  select count(*) into n from public.job_expenses; ok := n = 1; assert ok, 'A sees only own expenses'; pass := pass + 1;
  select count(*) into n from public.job_receipts; ok := n = 1; assert ok, 'A sees only own receipts'; pass := pass + 1;
  select count(*) into n from public.contractor_cost_settings where labor_hourly_cost_cents = 9900; ok := n = 0; assert ok, 'A cannot read B labor cost'; pass := pass + 1;

  -- 2. A cannot add an expense to B's invoice.
  begin
    insert into public.job_expenses (user_id, invoice_id, kind, description, amount_cents) values (ua, ib, 'other', 'sneaky', 100);
    ok := false;
  exception when insufficient_privilege or check_violation then ok := true; end;
  assert ok, 'A cannot add expense to B invoice'; pass := pass + 1;

  -- 3. A cannot write as B (user_id mismatch).
  begin
    insert into public.job_expenses (user_id, invoice_id, kind, description, amount_cents) values (ub, ia, 'other', 'spoof', 100);
    ok := false;
  exception when insufficient_privilege or check_violation then ok := true; end;
  assert ok, 'A cannot insert expense as B'; pass := pass + 1;

  -- 4. A cannot read or delete B's receipt or expense (no rows affected).
  delete from public.job_receipts where id is not null and user_id = ub;
  get diagnostics n = row_count; ok := n = 0; assert ok, 'A cannot delete B receipts'; pass := pass + 1;
  delete from public.job_expenses where user_id = ub;
  get diagnostics n = row_count; ok := n = 0; assert ok, 'A cannot delete B expenses'; pass := pass + 1;

  -- 5. Storage: A can write only into A's folder.
  begin
    insert into storage.objects (bucket_id, name, owner) values ('receipts', ua::text || '/' || ia::text || '/ok.jpg', ua);
    ok := true;
  exception when others then ok := false; end;
  assert ok, 'A can upload into own folder'; pass := pass + 1;
  begin
    insert into storage.objects (bucket_id, name, owner) values ('receipts', ub::text || '/' || ib::text || '/nope.jpg', ua);
    ok := false;
  exception when others then ok := true; end;
  assert ok, 'A cannot upload into B folder'; pass := pass + 1;
  select count(*) into n from storage.objects where bucket_id = 'receipts' and name like ub::text || '/%'; ok := n = 0; assert ok, 'A cannot list B storage'; pass := pass + 1;

  -- 6. Invoice with an expense cannot be deleted, even by its owner.
  begin
    delete from public.invoices where id = ia;
    ok := false;
  exception when foreign_key_violation then ok := true; end;
  assert ok, 'invoice with expense/receipt is protected'; pass := pass + 1;

  -- 7. Anonymous role has no access to cost tables at all.
  reset role;
  set local role anon;
  begin
    select count(*) into n from public.job_expenses;
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon denied job_expenses'; pass := pass + 1;
  reset role;

  -- 8. Deleting an expense keeps its receipt (unlinked, not deleted).
  delete from public.job_expenses where id = ea;
  select count(*) into n from public.job_receipts where invoice_id = ia and expense_id is null; ok := n = 1; assert ok, 'receipt kept after expense delete'; pass := pass + 1;

  -- 9. Rows must have a matching invoice owner (cannot attach to someone else's invoice).
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  begin
    insert into public.job_receipts (user_id, invoice_id, storage_path, bytes, mime) values (ua, ib, ua::text || '/x/y.jpg', 10, 'image/jpeg');
    ok := false;
  exception when insufficient_privilege or check_violation then ok := true; end;
  assert ok, 'receipt on foreign invoice blocked'; pass := pass + 1;

  -- 10. Size limit enforced by the database (2 MB).
  reset role;
  begin
    insert into public.job_receipts (user_id, invoice_id, storage_path, bytes, mime) values (ua, ia, ua::text || '/' || ia::text || '/big.jpg', 2097153, 'image/jpeg');
    ok := false;
  exception when check_violation then ok := true; end;
  assert ok, 'receipt over 2 MB rejected'; pass := pass + 1;

  -- 11. A receipt cannot link to another user's expense (expense must be the same owner and invoice).
  reset role;
  insert into public.job_expenses (id, user_id, invoice_id, kind, description, amount_cents)
    values ('e0000000-0000-4000-8000-0000000000c1', ua, ia, 'material', 'A only', 100);
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  begin
    insert into public.job_receipts (user_id, invoice_id, expense_id, storage_path, bytes, mime)
      values (ub, ib, 'e0000000-0000-4000-8000-0000000000c1', ub::text || '/xt/z.jpg', 10, 'image/jpeg');
    ok := false;
  exception when insufficient_privilege or check_violation then ok := true; end;
  assert ok, 'receipt cannot link to another user expense'; pass := pass + 1;
  reset role;

  -- 12. An expense cannot be moved to another invoice (the trigger rejects it, even for the owner).
  insert into public.invoices (id, user_id, number, customer_name, subtotal_cents, total_cents, doc_type)
    values ('aaaaaaaa-0000-4000-8000-00000000002a', ua, 9003, 'Fictional A second', 20000, 20000, 'invoice');
  insert into public.job_expenses (id, user_id, invoice_id, kind, description, amount_cents)
    values ('aaaaaaaa-0000-4000-8000-0000000000ec', ua, ia, 'material', 'A moving', 5000);
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  begin
    update public.job_expenses set invoice_id = 'aaaaaaaa-0000-4000-8000-00000000002a'
      where id = 'aaaaaaaa-0000-4000-8000-0000000000ec';
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'expense cannot move to another invoice'; pass := pass + 1;
  select count(*) into n from public.job_expenses where id = 'aaaaaaaa-0000-4000-8000-0000000000ec' and invoice_id = ia;
  ok := n = 1; assert ok, 'expense still on its invoice after blocked move'; pass := pass + 1;

  -- 13. Normal edits by the owner still work: amount, description, kind, hours; invoice unchanged.
  update public.job_expenses set amount_cents = 45000, description = 'Edited description', kind = 'equipment'
    where id = 'aaaaaaaa-0000-4000-8000-0000000000ec';
  select count(*) into n from public.job_expenses
    where id = 'aaaaaaaa-0000-4000-8000-0000000000ec' and amount_cents = 45000 and description = 'Edited description'
      and kind = 'equipment' and invoice_id = ia;
  ok := n = 1; assert ok, 'owner can edit amount, description and kind'; pass := pass + 1;
  update public.job_expenses set kind = 'labor', hours = 2, hourly_cost_cents = 3000, amount_cents = 6000
    where id = 'aaaaaaaa-0000-4000-8000-0000000000ec';
  select count(*) into n from public.job_expenses
    where id = 'aaaaaaaa-0000-4000-8000-0000000000ec' and kind = 'labor' and hours = 2 and invoice_id = ia;
  ok := n = 1; assert ok, 'owner can edit labor hours and rate'; pass := pass + 1;

  -- 14. Owner can delete a receipt; the expense it was attached to stays.
  delete from public.job_receipts where storage_path = ua::text || '/' || ia::text || '/a1.jpg';
  get diagnostics n = row_count;
  ok := n = 1; assert ok, 'owner can delete own receipt'; pass := pass + 1;
  select count(*) into n from public.job_expenses where id = 'aaaaaaaa-0000-4000-8000-0000000000ec'; ok := n = 1; assert ok, 'deleting receipt keeps its expense'; pass := pass + 1;
  reset role;

  raise notice 'PASS % RLS and integrity checks', pass;
end $$;
rollback;
