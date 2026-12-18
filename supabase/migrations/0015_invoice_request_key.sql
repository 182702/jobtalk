-- Offline invoices upload with a key made on the phone. The same key from the same account
-- always returns the same invoice, so a retry after a lost response can never create a second
-- invoice. This is enforced here in the database, not by matching names, dates or notes.
--
-- Not applied to production. Apply only after the owner approves a production migration.

alter table public.invoices add column if not exists client_request_id uuid;

-- A key is unique per account. Rows without a key (all online invoices) are not affected.
create unique index if not exists invoices_user_client_request_key
  on public.invoices (user_id, client_request_id)
  where client_request_id is not null;

create or replace function public.create_invoice(p_invoice jsonb, p_items jsonb)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_number integer;
  v_id uuid;
  v_key uuid := nullif(p_invoice->>'client_request_id', '')::uuid;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;

  -- Lock this account's profile first. Two calls from the same account run one after the
  -- other, so the second call sees the first call's invoice and returns it.
  perform 1 from profiles where id = v_user for update;
  if not found then
    raise exception 'profile missing';
  end if;

  if v_key is not null then
    select id into v_id from invoices where user_id = v_user and client_request_id = v_key;
    if v_id is not null then
      return v_id;
    end if;
  end if;

  update profiles set next_invoice_number = next_invoice_number + 1
    where id = v_user
    returning next_invoice_number - 1 into v_number;

  if v_number is null then
    raise exception 'profile missing';
  end if;

  insert into invoices (user_id, number, customer_name, customer_email,
                        issued_on, subtotal_cents, tax_rate_bps, tax_cents,
                        total_cents, notes, original_note, language, client_request_id)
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
          coalesce(p_invoice->>'language', 'en'),
          v_key)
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
