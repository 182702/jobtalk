-- Saves the contractor's remembered item prices in one transaction per user.
-- Concurrent invoice saves used to upsert price_list rows one request at a time through
-- PostgREST, which could deadlock. The advisory lock makes one user's price writes queue up,
-- and the rows are written in key order.
-- Runs as the signed-in user (security invoker), so row security still applies.

create or replace function public.remember_prices(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  r record;
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  perform pg_advisory_xact_lock(hashtext('price_list:' || uid::text));
  for r in
    select value->>'name' as name,
           value->>'name_key' as name_key,
           (value->>'rate_cents')::integer as rate_cents
    from jsonb_array_elements(p_rows) as value
    order by value->>'name_key'
  loop
    insert into price_list (user_id, name, name_key, rate_cents, last_used_at)
    values (uid, r.name, r.name_key, r.rate_cents, now())
    on conflict (user_id, name_key) do update
      set name = excluded.name,
          rate_cents = excluded.rate_cents,
          last_used_at = excluded.last_used_at;
  end loop;
end;
$$;

revoke all on function public.remember_prices(jsonb) from public;
grant execute on function public.remember_prices(jsonb) to authenticated;
