-- Reverses 103. Pack listings on the storefront are removed first, because without packs they have no meaning.
-- Stock quantities are unaffected: they were always stored in base units.
delete from public.storefront_items where pack_uid is not null;
drop function if exists public.sf_pos_packs(uuid, text[]);
drop index if exists public.uq_sf_items_pos_pack;
drop index if exists public.uq_sf_items_pos;
create unique index if not exists uq_sf_items_pos on public.storefront_items (location_id, pos_product_id) where source = 'pos';

create or replace function public.sf_items_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_mode text;
begin
  select inventory_mode into v_mode from public.storefront_settings where location_id = new.location_id;
  v_mode := coalesce(v_mode, 'curated');
  if tg_op = 'INSERT' then
    if new.source = 'pos' and v_mode <> 'pos_sync' then raise exception 'pos_items_not_allowed_in_curated_mode'; end if;
    if new.source = 'curated' and v_mode <> 'curated' then raise exception 'curated_items_not_allowed_in_pos_mode'; end if;
    if new.source = 'pos' and not exists (select 1 from public.inventory_cloud i
         where i.tenant_id = new.tenant_id and i.location_id = new.location_id and i.barcode = new.pos_product_id) then
      raise exception 'pos_product_not_found';
    end if;
    -- POS items carry no copy of name/price/qty: those are read live from the POS inventory
    if new.source = 'pos' then new.name := null; new.price := null; new.qty := null; end if;
  else
    if new.tenant_id <> old.tenant_id or new.location_id <> old.location_id or new.source <> old.source
       or new.pos_product_id is distinct from old.pos_product_id then
      raise exception 'item_identity_is_immutable';
    end if;
    if old.source = 'pos' and (new.name is distinct from old.name or new.price is distinct from old.price or new.qty is distinct from old.qty
                               or new.brand is distinct from old.brand or new.flavor is distinct from old.flavor or new.size is distinct from old.size) then
      raise exception 'pos_item_read_only';
    end if;
  end if;
  new.updated_by := public.sf_employee_uid();
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.sf_item_available(p_item uuid)
returns integer      -- null = unlimited
language plpgsql stable security definer set search_path = public as $$
declare it public.storefront_items; onhand integer; reserved integer;
begin
  select * into it from public.storefront_items where id = p_item;
  if it.id is null then return 0; end if;
  if it.source = 'pos' then
    select i.quantity into onhand from public.inventory_cloud i
     where i.tenant_id = it.tenant_id and i.location_id = it.location_id and i.barcode = it.pos_product_id
     order by i.updated_at desc limit 1;
    onhand := coalesce(onhand, 0);
  else
    onhand := it.qty;
    if onhand is null then return null; end if;
  end if;
  select coalesce(sum(ri.qty), 0) into reserved
    from public.reservation_items ri join public.reservations r on r.id = ri.reservation_id
   where ri.item_id = p_item and not ri.is_removed and r.status in ('new', 'confirmed', 'ready');
  return greatest(0, onhand - reserved);
end;
$$;

create or replace function public.storefront_menu_v2(p_location uuid)
returns table (item_id uuid, name text, brand text, flavor text, size text, category text, price numeric, image_url text, status text, available integer, sort_order integer)
language sql stable security definer set search_path = public as $$
  with base as (
    select it.id, it.sort_order, it.status as item_status, it.brand, it.flavor, it.size, it.image_url,
           coalesce(it.name, inv.name) as name, coalesce(it.category, inv.category) as category, coalesce(it.price, inv.price) as price,
           public.sf_item_available(it.id) as avail
      from public.storefront_items it
      join public.storefront_settings s on s.location_id = it.location_id and s.enabled
      left join lateral (select i.name, i.category, i.price from public.inventory_cloud i
                          where it.source = 'pos' and i.tenant_id = it.tenant_id and i.location_id = it.location_id and i.barcode = it.pos_product_id
                          order by i.updated_at desc limit 1) inv on true
     where it.location_id = p_location and it.status <> 'hidden'
       and not exists (select 1 from public.business_storefront_defaults d where d.tenant_id = it.tenant_id and not d.storefront_enabled))
  select id, name, brand, flavor, size, category, price, image_url,
         case when item_status = 'sold_out' or avail = 0 then 'sold_out' else 'available' end,
         avail, sort_order
    from base where name is not null and price is not null order by sort_order, name;
$$;

create or replace function public.create_reservation(p_location uuid, p_items jsonb, p_notes text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cust uuid := auth.uid(); v_prof public.storefront_customers; s public.storefront_settings; eff record; f record;
  v_ids uuid[]; v_line jsonb; v_it public.storefront_items; v_avail integer; v_qty integer; v_price numeric; v_name text; v_cat text;
  v_subtotal numeric(12,2) := 0; v_total_qty integer := 0; v_fee numeric(12,2) := 0; v_waived boolean := false; v_reason text;
  v_res public.reservations; v_id uuid := gen_random_uuid(); v_prepay boolean;
begin
  if v_cust is null then raise exception 'not authenticated'; end if;
  select * into s from public.storefront_settings where location_id = p_location;
  if s.location_id is null or not s.enabled then raise exception 'location_not_available'; end if;
  if not public.sf_accepting(p_location) then raise exception 'not_accepting_orders'; end if;
  if s.payment_mode <> 'pay_at_pickup' then
    select coalesce((value ->> 'enabled')::boolean, false) into v_prepay from public.app_config where key = 'storefront_prepay';
    raise exception 'prepay_not_available';       -- no implemented card path: always refuse
  end if;

  select * into v_prof from public.storefront_customers where id = v_cust;
  if v_prof.id is null or v_prof.age_verified is not true or v_prof.age_verified_at is null or v_prof.age_verified_at < now() - interval '365 days' then
    raise exception 'age_verification_required';
  end if;

  if (select count(*) from public.reservations where customer_id = v_cust and created_at > now() - interval '1 hour') >= 5 then raise exception 'rate_limited'; end if;
  if (select count(*) from public.reservations where customer_id = v_cust and location_id = p_location and status in ('new', 'confirmed', 'ready')) >= 3 then
    raise exception 'too_many_open_reservations';
  end if;

  select * into eff from public.sf_effective_settings(p_location);
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'cart_empty'; end if;

  -- lock every requested item in a fixed order: two customers racing for the last unit are serialized here
  select array_agg(distinct (x ->> 'item_id')::uuid order by (x ->> 'item_id')::uuid) into v_ids from jsonb_array_elements(p_items) x;
  perform 1 from public.storefront_items where id = any (v_ids) order by id for update;

  insert into public.reservations (id, code, tenant_id, location_id, customer_id, customer_name, status, payment_mode, age_verified_at_booking, notes, hold_expires_at)
  values (v_id, upper(substr(v_id::text, 1, 8)), s.tenant_id, p_location, v_cust,
          nullif(trim(coalesce(v_prof.first_name, '') || ' ' || coalesce(left(v_prof.last_name, 1) || '.', '')), ''),
          'new', 'pay_at_pickup', v_prof.age_verified_at, left(nullif(trim(p_notes), ''), 500), now() + make_interval(mins => eff.hold_minutes));

  for v_line in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((v_line ->> 'qty')::integer, 0);
    if v_qty < 1 then raise exception 'qty_invalid'; end if;
    if v_qty > eff.max_qty_per_item then raise exception 'qty_over_limit:%', v_line ->> 'item_id'; end if;
    select * into v_it from public.storefront_items where id = (v_line ->> 'item_id')::uuid and location_id = p_location;
    if v_it.id is null or v_it.status <> 'available' then raise exception 'item_unavailable:%', v_line ->> 'item_id'; end if;
    v_avail := public.sf_item_available(v_it.id);
    if v_avail is not null and v_avail < v_qty then raise exception 'insufficient_stock:%', v_it.id; end if;
    if v_it.source = 'pos' then
      select i.name, i.category, i.price into v_name, v_cat, v_price from public.inventory_cloud i
       where i.tenant_id = v_it.tenant_id and i.location_id = v_it.location_id and i.barcode = v_it.pos_product_id order by i.updated_at desc limit 1;
    else
      v_name := v_it.name; v_cat := v_it.category; v_price := v_it.price;
    end if;
    if v_price is null or v_name is null then raise exception 'item_unavailable:%', v_it.id; end if;
    insert into public.reservation_items (reservation_id, tenant_id, location_id, item_id, pos_product_id, name, category, unit_price, qty, line_total)
    values (v_id, s.tenant_id, p_location, v_it.id, v_it.pos_product_id, v_name, coalesce(v_it.category, v_cat), v_price, v_qty, v_price * v_qty);
    v_subtotal := v_subtotal + v_price * v_qty;
    v_total_qty := v_total_qty + v_qty;
  end loop;
  if v_total_qty > eff.max_items_per_order then raise exception 'too_many_items'; end if;

  select * into f from public.sf_fee_config(s.tenant_id);
  v_fee := public.sf_compute_fee(f.fee_type, f.fee_value, v_subtotal);
  if f.waived then v_waived := true; v_reason := 'business waiver';
  elsif f.first_order_waiver and not exists (select 1 from public.reservations r where r.customer_id = v_cust and r.tenant_id = s.tenant_id
                                                and r.id <> v_id and r.status not in ('cancelled', 'no_show')) then
    v_waived := true; v_reason := 'first order';
  end if;
  update public.reservations set subtotal = v_subtotal, fee_type = f.fee_type, fee_value = f.fee_value, fee_waived = v_waived, fee_waiver_reason = v_reason,
         fee_amount = case when v_waived then 0 else v_fee end, total = v_subtotal + case when v_waived then 0 else v_fee end
   where id = v_id returning * into v_res;

  insert into public.reservation_events (reservation_id, tenant_id, location_id, type, actor, detail)
  values (v_id, s.tenant_id, p_location, 'created', 'customer', jsonb_build_object('items', v_total_qty, 'subtotal', v_subtotal));
  insert into public.storefront_outbox (reservation_id, tenant_id, location_id, kind, audience) values (v_id, s.tenant_id, p_location, 'new_reservation', 'shop');
  perform public.sf_bump_menu(p_location);
  return public.sf_reservation_json(v_id);
end;
$$;

drop function if exists public.sf_items_list(uuid);
create or replace function public.sf_items_list(p_location uuid)
returns table (id uuid, source text, pos_product_id text, name text, brand text, flavor text, size text, price numeric, image_url text,
               category text, status text, qty integer, available integer, sort_order integer, read_only boolean, pos_missing boolean, updated_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.sf_can('storefront.view') then raise exception 'forbidden' using errcode = '42501'; end if;
  if public.sf_location_tenant(p_location) is distinct from public.current_tenant_id() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select it.id, it.source, it.pos_product_id, coalesce(it.name, inv.name), it.brand, it.flavor, it.size, coalesce(it.price, inv.price), it.image_url,
         coalesce(it.category, inv.category), it.status,
         case when it.source = 'pos' then inv.quantity else it.qty end,
         public.sf_item_available(it.id), it.sort_order, it.source = 'pos', it.source = 'pos' and inv.barcode is null, it.updated_at
    from public.storefront_items it
    left join lateral (select i.barcode, i.name, i.category, i.price, i.quantity from public.inventory_cloud i
                        where it.source = 'pos' and i.tenant_id = it.tenant_id and i.location_id = it.location_id and i.barcode = it.pos_product_id
                        order by i.updated_at desc limit 1) inv on true
   where it.location_id = p_location
   order by it.sort_order, it.created_at;
end;
$$;
revoke all on function public.sf_items_list(uuid) from public, anon;
grant execute on function public.sf_items_list(uuid) to authenticated;

alter table public.storefront_items drop column if exists pack_uid;
alter table public.reservation_items drop column if exists pack_uid;
alter table public.reservation_items drop column if exists units_per_item;
drop function if exists public.sf_pack_label(text, integer);
drop function if exists public.product_pack_history(uuid);
drop function if exists public.save_product_packs(text, jsonb, jsonb);
drop function if exists public.pack_product_list(text, uuid, integer);
drop function if exists public.product_packs_json(text);
alter table public.stock_movements_cloud drop column if exists pack_uid, drop column if exists pack_qty;
alter table public.transaction_items_cloud drop column if exists pack_uid, drop column if exists pack_name, drop column if exists pack_qty,
  drop column if exists units_per_pack, drop column if exists original_item_id;
drop table if exists public.product_packs;
drop table if exists public.product_qty_breaks;
drop function if exists public.product_packs_barcode();
drop function if exists public.pack_can_edit();
-- inventory_cloud.cost stays numeric(12,4): narrowing it would round stored costs.
