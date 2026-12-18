-- Saves the contractor's remembered item prices in one transaction per user.
-- Concurrent invoice saves used to upsert price_list rows one request at a time through
-- PostgREST, which could deadlock. The advisory lock makes one user's price writes queue up.
--
-- Security:
-- - security invoker: runs as the caller, so the price_list row policies (auth.uid() = user_id) apply.
-- - No user id parameter: the function can only write rows for auth.uid().
-- - name_key is computed here, never taken from the client. Input is validated and capped.
-- - Executable by signed-in users only (anon and public are revoked explicitly).

create or replace function public.remember_prices(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 150 then
    raise exception 'invalid price list payload' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('price_list:' || uid::text));

  -- One row per name key. Among the valid entries with the same key, the LAST one in the submitted
  -- list wins (ord is the position in the array). Invalid entries are dropped before the choice is made.
  insert into price_list (user_id, name, name_key, rate_cents, last_used_at)
  select uid, r.name, r.name_key, r.rate_cents, now()
  from (
    select distinct on (c.name_key)
           c.name,
           c.name_key,
           c.rate_cents
    from (
      select left(btrim(v.name), 200) as name,
             left(lower(btrim(regexp_replace(v.name, '\s+', ' ', 'g'))), 200) as name_key,
             v.rate_cents,
             v.ord
      from (
        -- Only a JSON string name and a JSON number rate of at most 9 digits are cast. Anything else
        -- (string, decimal, negative, null, missing, oversize) becomes NULL and the entry is skipped.
        -- The cast therefore never raises an error, so one bad entry cannot fail the whole save.
        select case when jsonb_typeof(e->'name') = 'string' then e->>'name' end as name,
               case when jsonb_typeof(e->'rate_cents') = 'number' and (e->>'rate_cents') ~ '^[0-9]{1,9}$'
                    then (e->>'rate_cents')::integer end as rate_cents,
               t.ord
        from jsonb_array_elements(p_rows) with ordinality as t(e, ord)
      ) v
      where v.name is not null
        and btrim(v.name) <> ''
        and length(v.name) <= 1000
        and v.rate_cents between 1 and 100000000
    ) c
    order by c.name_key, c.ord desc
  ) r
  on conflict (user_id, name_key) do update
    set name = excluded.name,
        rate_cents = excluded.rate_cents,
        last_used_at = excluded.last_used_at;
end;
$$;

revoke all on function public.remember_prices(jsonb) from public;
revoke all on function public.remember_prices(jsonb) from anon;
grant execute on function public.remember_prices(jsonb) to authenticated;
