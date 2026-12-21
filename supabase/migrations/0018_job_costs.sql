-- 0018: job costs for each invoice (the invoice is the job), private labor cost, receipt photos.
-- Everything here is private to the owner. Nothing is read by customer pages, PDFs, exports,
-- reminders or Stripe. Invoices cannot be deleted while they have expenses or receipts (restrict).
-- Not applied to production. Apply only after owner approval.

create table if not exists public.contractor_cost_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  labor_hourly_cost_cents integer check (labor_hourly_cost_cents is null or labor_hourly_cost_cents between 0 and 100000000),
  updated_at timestamptz not null default now()
);

create table if not exists public.job_expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  invoice_id uuid not null references public.invoices (id) on delete restrict,
  kind text not null check (kind in ('material', 'labor', 'subcontractor', 'fuel', 'equipment', 'other')),
  description text not null check (char_length(description) between 1 and 200),
  amount_cents integer not null check (amount_cents between 0 and 100000000),
  hours numeric(7, 2) check (hours is null or (hours > 0 and hours <= 1000)),
  hourly_cost_cents integer check (hourly_cost_cents is null or hourly_cost_cents between 0 and 100000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists job_expenses_invoice_idx on public.job_expenses (invoice_id);

create table if not exists public.job_receipts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  invoice_id uuid not null references public.invoices (id) on delete restrict,
  expense_id uuid references public.job_expenses (id) on delete set null,
  storage_path text not null unique check (char_length(storage_path) between 1 and 500),
  bytes integer not null check (bytes between 1 and 2097152),
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  created_at timestamptz not null default now(),
  check (split_part(storage_path, '/', 1) = user_id::text)
);
create index if not exists job_receipts_invoice_idx on public.job_receipts (invoice_id);

alter table public.contractor_cost_settings enable row level security;
alter table public.job_expenses enable row level security;
alter table public.job_receipts enable row level security;

drop policy if exists "cost settings: owner" on public.contractor_cost_settings;
create policy "cost settings: owner" on public.contractor_cost_settings for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "job expenses: owner" on public.job_expenses;
create policy "job expenses: owner" on public.job_expenses for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and exists (select 1 from public.invoices i where i.id = invoice_id and i.user_id = auth.uid()));

create index if not exists job_receipts_expense_idx on public.job_receipts (expense_id);

drop policy if exists "job receipts: owner" on public.job_receipts;
create policy "job receipts: owner" on public.job_receipts for all
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (select 1 from public.invoices i where i.id = invoice_id and i.user_id = auth.uid())
    and (expense_id is null or exists (
      select 1 from public.job_expenses e
      where e.id = expense_id and e.user_id = auth.uid() and e.invoice_id = job_receipts.invoice_id))
  );

revoke all on public.contractor_cost_settings, public.job_expenses, public.job_receipts from anon, public;
grant select, insert, update, delete on public.contractor_cost_settings, public.job_expenses, public.job_receipts to authenticated;

-- An expense stays on the invoice and owner it was created with. Receipts are linked to an expense
-- only when both belong to the same invoice, so moving an expense would break that link.
-- Amounts, descriptions, kinds and hours can still be edited normally.
create or replace function public.job_expenses_lock_owner_and_invoice()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.invoice_id is distinct from old.invoice_id or new.user_id is distinct from old.user_id then
    raise exception 'job expense cannot move to another invoice or owner' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists job_expenses_lock_owner_and_invoice on public.job_expenses;
create trigger job_expenses_lock_owner_and_invoice
  before update on public.job_expenses
  for each row execute function public.job_expenses_lock_owner_and_invoice();

-- Private receipt photos. Not public. Each file lives under <user id>/...
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 2097152, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "receipts: owner read" on storage.objects;
create policy "receipts: owner read" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "receipts: owner upload" on storage.objects;
create policy "receipts: owner upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "receipts: owner delete" on storage.objects;
create policy "receipts: owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text);
