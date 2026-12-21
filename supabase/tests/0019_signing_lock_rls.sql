-- Local sandbox only. Fictional users. Runs in one transaction that is rolled back.
-- Checks: a signing lock is visible and removable only by its owner, can name only the owner's
-- invoice, and anon has no access.
begin;
do $$
declare
  ua uuid := '11111111-1111-4111-8111-111111111111';
  ub uuid := '22222222-2222-4222-8222-222222222222';
  ia uuid := 'aaaaaaaa-0000-4000-8000-00000000000a';
  ib uuid := 'bbbbbbbb-0000-4000-8000-00000000000b';
  n int;
  ok boolean;
  pass int := 0;
begin
  insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, instance_id)
  values
    (ua, 'authenticated', 'authenticated', 'lock-a@example.test', '', now(), now(), now(), '00000000-0000-0000-0000-000000000000'),
    (ub, 'authenticated', 'authenticated', 'lock-b@example.test', '', now(), now(), now(), '00000000-0000-0000-0000-000000000000');
  insert into public.invoices (id, user_id, number, customer_name, subtotal_cents, total_cents, doc_type)
  values (ia, ua, 9101, 'Fictional A', 100000, 100000, 'invoice'),
         (ib, ub, 9102, 'Fictional B', 50000, 50000, 'invoice');
  insert into public.signing_locks (user_id, invoice_id, kind) values (ua, ia, 'approve');

  -- 1. Owner A sees only A's lock.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  select count(*) into n from public.signing_locks; ok := n = 1; assert ok, 'A sees own lock only'; pass := pass + 1;

  -- 2. A cannot lock B's invoice.
  begin
    insert into public.signing_locks (user_id, invoice_id, kind) values (ua, ib, 'approve')
    on conflict (user_id) do update set invoice_id = excluded.invoice_id;
    ok := false;
  exception when insufficient_privilege or check_violation then ok := true; end;
  assert ok, 'A cannot lock B invoice'; pass := pass + 1;

  -- 3. A cannot remove B's lock or write B's lock.
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  -- B has no lock row, so nothing of A's is visible to B.
  select count(*) into n from public.signing_locks where user_id = ua; ok := n = 0; assert ok, 'B cannot read A lock'; pass := pass + 1;
  begin
    delete from public.signing_locks where user_id = ua;
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'B cannot delete A lock'; pass := pass + 1;

  -- 4. A cannot remove A's own lock through the API either. Only the verified-password server route
  --    (admin client) removes a lock, so a still-signed-in device cannot clear it without the password.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  begin
    delete from public.signing_locks where user_id = ua;
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'A cannot delete own lock directly (no delete grant)'; pass := pass + 1;
  reset role;
  select count(*) into n from public.signing_locks where user_id = ua; ok := n = 1; assert ok, 'A own lock still present after direct delete attempt'; pass := pass + 1;
  -- the admin path (service role, used only after a verified password) still removes it
  delete from public.signing_locks where user_id = ua;
  get diagnostics n = row_count; ok := n = 1; assert ok, 'server path removes the lock'; pass := pass + 1;

  -- 5. Anon has no access.
  reset role;
  set local role anon;
  begin
    perform 1 from public.signing_locks;
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon cannot read locks'; pass := pass + 1;

  raise notice 'signing lock RLS: % checks passed', pass;
end $$;
rollback;
