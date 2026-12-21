-- READ-ONLY preflight for migration 0018 (job costs). Run in the Supabase SQL editor on PRODUCTION
-- before any change. It only reads. The transaction is set read-only and ends with ROLLBACK.
-- Expected before 0018: every "absent" row is ABSENT and every "present" row is PRESENT.
begin read only;
select 'job_expenses table' as check_name,
  case when to_regclass('public.job_expenses') is null then 'ABSENT' else 'PRESENT' end as state
union all select 'job_receipts table', case when to_regclass('public.job_receipts') is null then 'ABSENT' else 'PRESENT' end
union all select 'contractor_cost_settings table', case when to_regclass('public.contractor_cost_settings') is null then 'ABSENT' else 'PRESENT' end
union all select 'receipts storage bucket',
  case when exists (select 1 from storage.buckets where id = 'receipts') then 'PRESENT' else 'ABSENT' end
union all select 'storage.buckets table present', case when to_regclass('storage.buckets') is null then 'ABSENT' else 'PRESENT' end
union all select 'storage.objects table present', case when to_regclass('storage.objects') is null then 'ABSENT' else 'PRESENT' end
union all select 'storage.buckets.allowed_mime_types column (needed by 0018)',
  case when exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then 'PRESENT' else 'ABSENT' end
union all select 'storage.buckets.file_size_limit column (needed by 0018)',
  case when exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit') then 'PRESENT' else 'ABSENT' end
union all select 'invoices table (dependency)', case when to_regclass('public.invoices') is null then 'ABSENT' else 'PRESENT' end
union all select 'profiles table (dependency)', case when to_regclass('public.profiles') is null then 'ABSENT' else 'PRESENT' end
union all select 'invoice_payments table (expected ABSENT by owner decision)', case when to_regclass('public.invoice_payments') is null then 'ABSENT' else 'PRESENT' end
union all select 'existing logos bucket (storage precedent)',
  case when exists (select 1 from storage.buckets where id = 'logos') then 'PRESENT' else 'ABSENT' end
union all select 'invoices row count (info only)', (select count(*)::text from public.invoices)
union all select 'migrations 0015/0016 markers (info only)',
  coalesce((select string_agg(distinct proname, ', ') from pg_proc where proname in ('create_invoice','update_invoice','remember_prices')), 'none');
rollback;
