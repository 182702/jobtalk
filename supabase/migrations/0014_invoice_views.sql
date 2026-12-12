-- "Viewed": when the customer opened the invoice link. Written only by the server (service role).
alter table public.invoices add column if not exists viewed_at timestamptz, add column if not exists last_viewed_at timestamptz, add column if not exists view_count integer not null default 0;
create or replace function public.mark_invoice_viewed(p_token text, p_viewer uuid) returns void language sql security definer set search_path = public as $$ update invoices set viewed_at = coalesce(viewed_at, now()), last_viewed_at = now(), view_count = view_count + 1 where public_token = p_token and (p_viewer is null or user_id <> p_viewer); $$;
revoke execute on function public.mark_invoice_viewed(text, uuid) from public, anon, authenticated;
