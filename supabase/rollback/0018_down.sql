-- ROLLBACK for 0018 (job costs). Refuses to run if any expense or receipt exists, so no data is lost silently.
-- To remove receipts, the owner must first delete them in the app (which removes the photo files).
do $$
begin
  if exists (select 1 from public.job_receipts) or exists (select 1 from public.job_expenses) then
    raise exception 'rollback refused: job_expenses or job_receipts still has rows';
  end if;
end $$;
drop policy if exists "receipts: owner delete" on storage.objects;
drop policy if exists "receipts: owner upload" on storage.objects;
drop policy if exists "receipts: owner read" on storage.objects;
drop table if exists public.job_receipts;
drop table if exists public.job_expenses;
drop table if exists public.contractor_cost_settings;
