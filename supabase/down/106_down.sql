-- Reverses 106. Stock changes already posted by counts stay; counts, results and the shrink history are dropped.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'ct\_%' loop
    execute format('drop function if exists %s cascade', f.sig);
  end loop;
end $$;
drop table if exists public.count_reviews, public.count_adjustments, public.count_entries, public.count_session_items, public.count_sessions, public.count_settings;
alter table public.daily_sales_summary drop column if exists cloud_id;
create or replace function public.location_stock_ledger()
returns table(barcode text, total bigint, has_baseline boolean) language sql stable security invoker set search_path = public as $$
  select m.barcode, sum(m.delta)::bigint, bool_or(m.reason = 'baseline')
    from public.stock_movements_cloud m
   where m.tenant_id = public.current_tenant_id() and m.location_id = public.current_location_id() and m.barcode is not null
   group by m.barcode;
$$;
grant execute on function public.location_stock_ledger() to authenticated;
