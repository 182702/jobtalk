-- ROLLBACK for migration 0015. NOT applied anywhere. Use only if 0015 must be undone.
-- Restores the create_invoice function exactly as defined in 0002, then removes the request key.
-- Effects: invoices created with a request key keep their rows (only the key column is removed).
-- Existing app builds that do not send a key are unaffected. Requires the same owner approval as the apply step.

begin;

-- 1. Put back the previous function (from 0002_invoice_language.sql, unchanged).
create or replace function public.create_invoice(p_invoice jsonb, p_items jsonb)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_number integer;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;

  update profiles set next_invoice_number = next_invoice_number + 1
    where id = v_user
    returning next_invoice_number - 1 into v_number;

  if v_number is null then
    raise exception 'profile missing';
  end if;

  insert into invoices (user_id, number, customer_name, customer_email,
                        issued_on, subtotal_cents, tax_rate_bps, tax_cents,
                        total_cents, notes, original_note, language)
  values (v_user, v_number,
          coalesce(p_invoice->>'customer_name', ''),
          coalesce(p_invoice->>'customer_email', ''),
          coalesce((p_invoice->>'issued_on')::date, current_date),
          (p_invoice->>'subtotal_cents')::integer,
          (p_invoice->>'tax_rate_bps')::integer,
          (p_invoice->>'tax_cents')::integer,
          (p_invoice->>'total_cents')::integer,
          coalesce(p_invoice->>'notes', ''),
          coalesce(p_invoice->>'original_note', ''),
          coalesce(p_invoice->>'language', 'en'))
  returning id into v_id;

  insert into line_items (invoice_id, position, description, quantity, rate_cents)
  select v_id, (ord - 1)::integer,
         coalesce(item->>'description', ''),
         (item->>'quantity')::numeric,
         (item->>'rate_cents')::integer
  from jsonb_array_elements(p_items) with ordinality as t(item, ord);

  return v_id;
end;
$$;

-- 2. Remove the key index and column. Data in every other column is untouched.
drop index if exists public.invoices_user_client_request_key;
alter table public.invoices drop column if exists client_request_id;

commit;
