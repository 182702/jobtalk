-- ROLLBACK for 0019 (signing lock). Run only AFTER the app has been rolled back to a build that does
-- not check signing_locks. The new proxy fails closed when this table is missing, so running this
-- while the new build is live locks every signed-in contractor out.
-- Refuses while any lock is active, so no contractor is released silently.
do $$
begin
  if exists (select 1 from public.signing_locks) then
    raise exception 'rollback refused: signing_locks still has active locks';
  end if;
end $$;
drop policy if exists signing_locks_owner_select on public.signing_locks;
drop policy if exists signing_locks_owner_insert on public.signing_locks;
drop policy if exists signing_locks_owner_update on public.signing_locks;
drop table if exists public.signing_locks;
