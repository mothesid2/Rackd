-- Location-wide stock ledger: every register's stock movements summed per barcode. Registers use it to
-- converge their local stock automatically (no manual updates). A barcode is only reconciled once it has a
-- 'baseline' movement, so nothing is touched until stock_baseline_from_register() has been run.

create or replace function public.location_stock_ledger()
returns table(barcode text, total bigint, has_baseline boolean)
language sql
stable
security invoker
set search_path = public
as $$
  select m.barcode, sum(m.delta)::bigint, bool_or(m.reason = 'baseline')
    from public.stock_movements_cloud m
   where m.tenant_id = public.current_tenant_id()
     and m.location_id = public.current_location_id()
     and m.barcode is not null
   group by m.barcode;
$$;
grant execute on function public.location_stock_ledger() to authenticated;

-- One-time (re-runnable) baseline: make the ledger equal one register's current stock, per barcode.
-- Replaces any earlier baseline rows. Run AFTER that register has pushed fresh inventory snapshots.
create or replace function public.stock_baseline_from_register(p_tenant uuid, p_location uuid, p_register text)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare n integer;
begin
  delete from public.stock_movements_cloud
   where tenant_id = p_tenant and location_id = p_location and reason = 'baseline';

  insert into public.stock_movements_cloud (movement_uid, tenant_id, location_id, register_id, product_id, barcode, delta, reason, created_at)
  select gen_random_uuid(), i.tenant_id, i.location_id, p_register, i.id, i.barcode,
         i.quantity - coalesce(l.total, 0), 'baseline', now()
    from public.inventory_cloud i
    left join (
      select m.barcode, sum(m.delta) as total
        from public.stock_movements_cloud m
       where m.tenant_id = p_tenant and m.location_id = p_location
       group by m.barcode
    ) l on l.barcode = i.barcode
   where i.tenant_id = p_tenant and i.location_id = p_location
     and i.register_id = p_register and i.barcode is not null;

  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.stock_baseline_from_register(uuid, uuid, text) from public, anon, authenticated;
