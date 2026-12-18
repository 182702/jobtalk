-- Rollback for 0016. Roll back the app first (the route will stop calling this function).
drop function if exists public.remember_prices(jsonb);
