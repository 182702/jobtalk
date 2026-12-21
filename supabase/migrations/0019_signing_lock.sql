-- Signing lock: while a contractor hands the phone to a customer for a signature, the
-- signed-in account is locked to that one invoice's signing screen. The lock lives in the
-- database (not in a cookie or in the page), so refresh, a new tab, Back or typing a URL
-- cannot get past it. Only a verified password re-entry (server route) deletes the row.
create table if not exists public.signing_locks (
  user_id uuid primary key references auth.users (id) on delete cascade,
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  kind text not null check (kind in ('approve', 'complete')),
  started_at timestamptz not null default now()
);

alter table public.signing_locks enable row level security;

drop policy if exists signing_locks_owner_select on public.signing_locks;
create policy signing_locks_owner_select on public.signing_locks
  for select to authenticated using (user_id = auth.uid());

drop policy if exists signing_locks_owner_insert on public.signing_locks;
create policy signing_locks_owner_insert on public.signing_locks
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.invoices i where i.id = invoice_id and i.user_id = auth.uid())
  );

drop policy if exists signing_locks_owner_update on public.signing_locks;
create policy signing_locks_owner_update on public.signing_locks
  for update to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.invoices i where i.id = invoice_id and i.user_id = auth.uid())
  );

-- No delete policy and no delete grant for the signed-in owner. Only the server route that has
-- verified the password (app/api/signing/unlock) removes a lock, with the admin client. If the owner's
-- session could delete its own lock, a device still signed in could clear the lock without a password.
drop policy if exists signing_locks_owner_delete on public.signing_locks;

revoke all on public.signing_locks from anon, public;
revoke delete on public.signing_locks from authenticated;
grant select, insert, update on public.signing_locks to authenticated;
