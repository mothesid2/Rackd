-- 103: pack conversion. One stock quantity per product in base units; packs describe how many units they hold.
-- Packs and quantity prices belong to the business and are tied to a product by its barcode (register ids differ).
-- Additive. Apply this BEFORE releasing the POS version that sends pack rows. Reverse with supabase/down/103_down.sql.

create table if not exists public.product_packs (
  uid                  uuid not null,
  tenant_id            uuid not null,
  product_barcode      text not null,
  name                 text not null check (char_length(trim(name)) between 1 and 60),
  units_per_pack       integer not null check (units_per_pack >= 2),
  barcode              text,
  cost                 numeric(12,4) check (cost is null or cost >= 0),
  price                numeric(12,2) check (price is null or price >= 0),
  is_default_receiving boolean not null default false,
  is_sellable          boolean not null default true,
  sort_order           integer not null default 0,
  inner_pack_uid       uuid,
  inner_qty            integer check (inner_qty is null or inner_qty >= 1),
  is_active            boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  cloud_id             bigint generated always as identity,
  primary key (tenant_id, uid)
);
create index if not exists idx_product_packs_product on public.product_packs (tenant_id, product_barcode) where is_active;
create index if not exists idx_product_packs_pull_order on public.product_packs (updated_at, cloud_id);

-- A pack barcode names one pack. Two registers can take the same barcode while offline; refusing the later one would
-- leave its sync queue stuck, so the newest row keeps the barcode and the older row gives it up.
create unique index if not exists uq_product_packs_barcode on public.product_packs (tenant_id, barcode) where is_active and barcode is not null;
create or replace function public.product_packs_barcode()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.barcode := nullif(trim(new.barcode), '');
  if new.is_active and new.barcode is not null then
    update public.product_packs set barcode = null
     where tenant_id = new.tenant_id and barcode = new.barcode and uid <> new.uid and is_active;
  end if;
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  return new;
end;
$$;
drop trigger if exists trg_product_packs_barcode on public.product_packs;
create trigger trg_product_packs_barcode before insert or update on public.product_packs for each row execute function public.product_packs_barcode();

create table if not exists public.product_qty_breaks (
  uid             uuid not null,
  tenant_id       uuid not null,
  product_barcode text not null,
  min_qty         integer not null check (min_qty >= 2),
  unit_price      numeric(12,2) not null check (unit_price >= 0),
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  cloud_id        bigint generated always as identity,
  primary key (tenant_id, uid)
);
create index if not exists idx_product_qty_breaks_product on public.product_qty_breaks (tenant_id, product_barcode) where is_active;
create index if not exists idx_product_qty_breaks_pull_order on public.product_qty_breaks (updated_at, cloud_id);
drop trigger if exists trg_product_qty_breaks_updated_at on public.product_qty_breaks;
create trigger trg_product_qty_breaks_updated_at before update on public.product_qty_breaks for each row execute function public.set_updated_at();

-- Row access: only the signed-in business, and only register, manager and owner sign-ins (never a staff app or customer sign-in).
create or replace function public.pack_can_edit()
returns boolean language sql stable set search_path = public as $$
  select coalesce(auth.jwt() ->> 'kind', 'register') in ('register', 'manager', 'owner', 'business');
$$;
do $$
declare t text;
begin
  foreach t in array array['product_packs', 'product_qty_breaks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (tenant_id = public.current_tenant_id() and public.pack_can_edit())', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (tenant_id = public.current_tenant_id() and public.pack_can_edit())', t || '_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format('create policy %I on public.%I for update to authenticated using (tenant_id = public.current_tenant_id() and public.pack_can_edit()) with check (tenant_id = public.current_tenant_id())', t || '_update', t);
  end loop;
end $$;

-- Which pack a movement or sale line used. The base-unit quantity stays the quantity of record.
alter table public.stock_movements_cloud add column if not exists pack_uid uuid;
alter table public.stock_movements_cloud add column if not exists pack_qty integer;
alter table public.transaction_items_cloud add column if not exists pack_uid uuid;
alter table public.transaction_items_cloud add column if not exists pack_name text;
alter table public.transaction_items_cloud add column if not exists pack_qty integer;
alter table public.transaction_items_cloud add column if not exists units_per_pack integer;
alter table public.transaction_items_cloud add column if not exists original_item_id bigint;
-- unit cost = pack cost / units, kept to 4 decimals
alter table public.inventory_cloud alter column cost type numeric(12,4);

-- Save every pack and quantity price of one product (Manager Portal and Owner Console). Packs left out are switched off, never deleted.
create or replace function public.save_product_packs(p_barcode text, p_packs jsonb, p_breaks jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_tenant uuid := public.current_tenant_id(); k jsonb; b jsonb; v_uid uuid; v_code text; v_keep uuid[] := '{}'; v_units integer; v_inner integer; n integer := 0;
begin
  if v_tenant is null or not (public.is_manager() or public.sf_is_owner()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.inventory_cloud i where i.tenant_id = v_tenant and i.barcode = p_barcode) then raise exception 'product_not_found'; end if;
  if jsonb_typeof(p_packs) <> 'array' then raise exception 'packs_invalid'; end if;
  for k in select * from jsonb_array_elements(p_packs) loop
    v_uid := coalesce(nullif(k ->> 'uid', '')::uuid, gen_random_uuid());
    if (k ->> 'units_per_pack') !~ '^[0-9]+$' or (k ->> 'units_per_pack')::integer < 2 then raise exception 'units_invalid:%', k ->> 'name'; end if;
    v_units := (k ->> 'units_per_pack')::integer;
    if nullif(k ->> 'inner_pack_uid', '') is not null then
      select (x ->> 'units_per_pack')::integer into v_inner from jsonb_array_elements(p_packs) x where x ->> 'uid' = k ->> 'inner_pack_uid';
      if v_inner is null or v_inner * (k ->> 'inner_qty')::integer is distinct from v_units then raise exception 'levels_inconsistent:%', k ->> 'name'; end if;
    end if;
    v_code := nullif(trim(k ->> 'barcode'), '');
    if v_code is not null and (exists (select 1 from public.inventory_cloud i where i.tenant_id = v_tenant and i.barcode = v_code)
        or exists (select 1 from public.product_packs o where o.tenant_id = v_tenant and o.barcode = v_code and o.is_active and o.product_barcode <> p_barcode)
        or (select count(*) from jsonb_array_elements(p_packs) x where trim(x ->> 'barcode') = v_code) > 1) then
      raise exception 'barcode_in_use:%', v_code;
    end if;
    if exists (select 1 from public.product_packs o where o.tenant_id = v_tenant and o.uid = v_uid and o.product_barcode <> p_barcode) then raise exception 'pack_not_found'; end if;
    insert into public.product_packs (uid, tenant_id, product_barcode, name, units_per_pack, barcode, cost, price, is_default_receiving, is_sellable, sort_order, inner_pack_uid, inner_qty)
    values (v_uid, v_tenant, p_barcode, trim(k ->> 'name'), v_units, v_code, (k ->> 'cost')::numeric, (k ->> 'price')::numeric,
            coalesce((k ->> 'is_default_receiving')::boolean, false), coalesce((k ->> 'is_sellable')::boolean, true), n,
            nullif(k ->> 'inner_pack_uid', '')::uuid, (k ->> 'inner_qty')::integer)
    on conflict (tenant_id, uid) do update set name = excluded.name, units_per_pack = excluded.units_per_pack, barcode = excluded.barcode, cost = excluded.cost,
      price = excluded.price, is_default_receiving = excluded.is_default_receiving, is_sellable = excluded.is_sellable, sort_order = excluded.sort_order,
      inner_pack_uid = excluded.inner_pack_uid, inner_qty = excluded.inner_qty, is_active = true;
    v_keep := v_keep || v_uid; n := n + 1;
  end loop;
  update public.product_packs set is_active = false where tenant_id = v_tenant and product_barcode = p_barcode and is_active and not (uid = any (v_keep));
  if p_breaks is not null then
    update public.product_qty_breaks set is_active = false where tenant_id = v_tenant and product_barcode = p_barcode and is_active;
    for b in select * from jsonb_array_elements(p_breaks) loop
      insert into public.product_qty_breaks (uid, tenant_id, product_barcode, min_qty, unit_price)
      values (gen_random_uuid(), v_tenant, p_barcode, (b ->> 'min_qty')::integer, (b ->> 'unit_price')::numeric);
    end loop;
  end if;
  return public.product_packs_json(p_barcode);
end;
$$;

create or replace function public.product_packs_json(p_barcode text)
returns jsonb language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'packs', coalesce((select jsonb_agg(to_jsonb(k) - 'tenant_id' - 'cloud_id' order by k.sort_order, k.units_per_pack) from public.product_packs k
                        where k.tenant_id = public.current_tenant_id() and k.product_barcode = p_barcode and k.is_active), '[]'::jsonb),
    'breaks', coalesce((select jsonb_agg(jsonb_build_object('min_qty', b.min_qty, 'unit_price', b.unit_price) order by b.min_qty) from public.product_qty_breaks b
                        where b.tenant_id = public.current_tenant_id() and b.product_barcode = p_barcode and b.is_active), '[]'::jsonb));
$$;

-- Every product of the business with its packs, for the portal pack list. Stock is per location.
create or replace function public.pack_product_list(p_search text default null, p_location uuid default null, p_limit integer default 200)
returns table (barcode text, name text, category text, price numeric, quantity bigint, packs jsonb, breaks jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_manager() or public.sf_is_owner()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  with latest as (
    select distinct on (i.location_id, i.barcode) i.barcode as code, i.name as item, i.category as cat, i.price as unit_price, i.quantity as qty
      from public.inventory_cloud i
     where i.tenant_id = public.current_tenant_id() and i.barcode is not null and coalesce(i.is_active, true)
       and (p_location is null or i.location_id = p_location)
       and (p_search is null or trim(p_search) = '' or strpos(lower(i.name), lower(trim(p_search))) > 0 or i.barcode = trim(p_search)
            or i.barcode in (select k.product_barcode from public.product_packs k where k.tenant_id = public.current_tenant_id() and k.is_active and k.barcode = trim(p_search)))
     order by i.location_id, i.barcode, i.updated_at desc)
  select l.code, max(l.item), max(l.cat), max(l.unit_price), sum(l.qty)::bigint,
         public.product_packs_json(l.code) -> 'packs', public.product_packs_json(l.code) -> 'breaks'
    from latest l group by l.code order by max(l.item) limit greatest(1, least(p_limit, 1000));
end;
$$;

-- How often a pack appears in past receiving and sales: shown before it is removed.
create or replace function public.product_pack_history(p_uid uuid)
returns integer language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_manager() or public.sf_is_owner()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select count(*) from public.stock_movements_cloud where tenant_id = public.current_tenant_id() and pack_uid = p_uid)
       + (select count(*) from public.transaction_items_cloud where tenant_id = public.current_tenant_id() and pack_uid = p_uid);
end;
$$;

-- ---------------------------------------------------------------- storefront: a case can be listed as its own item
create or replace function public.sf_pack_label(p_name text, p_units integer)
returns text language sql immutable as $$ select case when p_name ~ '[0-9]' then p_name else p_name || ' of ' || p_units end $$;

alter table public.storefront_items add column if not exists pack_uid uuid;
alter table public.reservation_items add column if not exists pack_uid uuid;
alter table public.reservation_items add column if not exists units_per_item integer not null default 1 check (units_per_item >= 1);
drop index if exists public.uq_sf_items_pos;
create unique index if not exists uq_sf_items_pos on public.storefront_items (location_id, pos_product_id) where source = 'pos' and pack_uid is null;
create unique index if not exists uq_sf_items_pos_pack on public.storefront_items (location_id, pack_uid) where pack_uid is not null;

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
    if new.pack_uid is not null and (new.source <> 'pos' or not exists (select 1 from public.product_packs k
         where k.tenant_id = new.tenant_id and k.uid = new.pack_uid and k.product_barcode = new.pos_product_id and k.is_active and k.is_sellable)) then
      raise exception 'pack_not_sellable';
    end if;
    -- POS items carry no copy of name/price/qty: those are read live from the POS inventory
    if new.source = 'pos' then new.name := null; new.price := null; new.qty := null; end if;
  else
    if new.tenant_id <> old.tenant_id or new.location_id <> old.location_id or new.source <> old.source
       or new.pos_product_id is distinct from old.pos_product_id or new.pack_uid is distinct from old.pack_uid then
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
returns integer      -- null = unlimited; a pack listing answers in packs
language plpgsql stable security definer set search_path = public as $$
declare it public.storefront_items; onhand integer; reserved integer; v_units integer := 1;
begin
  select * into it from public.storefront_items where id = p_item;
  if it.id is null then return 0; end if;
  if it.source = 'pos' then
    if it.pack_uid is not null then
      select k.units_per_pack into v_units from public.product_packs k
       where k.tenant_id = it.tenant_id and k.uid = it.pack_uid and k.is_active and k.is_sellable;
      if v_units is null then return 0; end if;
    end if;
    select i.quantity into onhand from public.inventory_cloud i
     where i.tenant_id = it.tenant_id and i.location_id = it.location_id and i.barcode = it.pos_product_id
     order by i.updated_at desc limit 1;
    onhand := coalesce(onhand, 0);
    -- single units and packs of one product draw on the same stock, so holds are added up in base units
    select coalesce(sum(ri.qty * ri.units_per_item), 0) into reserved
      from public.reservation_items ri join public.reservations r on r.id = ri.reservation_id
     where ri.location_id = it.location_id and ri.pos_product_id = it.pos_product_id and not ri.is_removed and r.status in ('new', 'confirmed', 'ready');
    return greatest(0, onhand - reserved) / v_units;
  end if;
  onhand := it.qty;
  if onhand is null then return null; end if;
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
           case when it.pack_uid is null then coalesce(it.name, inv.name) else inv.name || ' (' || public.sf_pack_label(k.name, k.units_per_pack) || ')' end as name, coalesce(it.category, inv.category) as category, case when it.pack_uid is null then coalesce(it.price, inv.price) else coalesce(k.price, inv.price * k.units_per_pack) end as price,
           public.sf_item_available(it.id) as avail
      from public.storefront_items it
      join public.storefront_settings s on s.location_id = it.location_id and s.enabled
      left join lateral (select i.name, i.category, i.price from public.inventory_cloud i
                          where it.source = 'pos' and i.tenant_id = it.tenant_id and i.location_id = it.location_id and i.barcode = it.pos_product_id
                          order by i.updated_at desc limit 1) inv on true
      left join public.product_packs k on it.pack_uid is not null and k.tenant_id = it.tenant_id and k.uid = it.pack_uid and k.is_active and k.is_sellable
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
  v_res public.reservations; v_id uuid := gen_random_uuid(); v_prepay boolean; v_units integer; v_pack public.product_packs;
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
  -- (a pack listing and the single-unit listing of one product share stock, so both rows are locked)
  perform 1 from public.storefront_items si where si.location_id = p_location
    and (si.id = any (v_ids) or (si.source = 'pos' and si.pos_product_id in (select x.pos_product_id from public.storefront_items x where x.id = any (v_ids))))
    order by si.id for update;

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
    v_units := 1;
    if v_it.source = 'pos' then
      select i.name, i.category, i.price into v_name, v_cat, v_price from public.inventory_cloud i
       where i.tenant_id = v_it.tenant_id and i.location_id = v_it.location_id and i.barcode = v_it.pos_product_id order by i.updated_at desc limit 1;
      if v_it.pack_uid is not null then
        select * into v_pack from public.product_packs k where k.tenant_id = v_it.tenant_id and k.uid = v_it.pack_uid and k.is_active and k.is_sellable;
        if v_pack.uid is null then raise exception 'item_unavailable:%', v_it.id; end if;
        v_units := v_pack.units_per_pack;
        v_name := v_name || ' (' || public.sf_pack_label(v_pack.name, v_units) || ')';
        v_price := coalesce(v_pack.price, v_price * v_units);
      end if;
    else
      v_name := v_it.name; v_cat := v_it.category; v_price := v_it.price;
    end if;
    if v_price is null or v_name is null then raise exception 'item_unavailable:%', v_it.id; end if;
    insert into public.reservation_items (reservation_id, tenant_id, location_id, item_id, pos_product_id, name, category, unit_price, qty, line_total, pack_uid, units_per_item)
    values (v_id, s.tenant_id, p_location, v_it.id, v_it.pos_product_id, v_name, coalesce(v_it.category, v_cat), v_price, v_qty, v_price * v_qty, v_it.pack_uid, v_units);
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
               category text, status text, qty integer, available integer, sort_order integer, read_only boolean, pos_missing boolean, updated_at timestamptz, pack_uid uuid, units_per_item integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.sf_can('storefront.view') then raise exception 'forbidden' using errcode = '42501'; end if;
  if public.sf_location_tenant(p_location) is distinct from public.current_tenant_id() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select it.id, it.source, it.pos_product_id, case when it.pack_uid is null then coalesce(it.name, inv.name) else inv.name || ' (' || public.sf_pack_label(k.name, k.units_per_pack) || ')' end, it.brand, it.flavor, it.size, case when it.pack_uid is null then coalesce(it.price, inv.price) else coalesce(k.price, inv.price * k.units_per_pack)::numeric end, it.image_url,
         coalesce(it.category, inv.category), it.status,
         case when it.source = 'pos' then inv.quantity / coalesce(k.units_per_pack, 1) else it.qty end,
         public.sf_item_available(it.id), it.sort_order, it.source = 'pos', it.source = 'pos' and (inv.barcode is null or (it.pack_uid is not null and k.uid is null)), it.updated_at, it.pack_uid, coalesce(k.units_per_pack, 1)
    from public.storefront_items it
    left join lateral (select i.barcode, i.name, i.category, i.price, i.quantity from public.inventory_cloud i
                        where it.source = 'pos' and i.tenant_id = it.tenant_id and i.location_id = it.location_id and i.barcode = it.pos_product_id
                        order by i.updated_at desc limit 1) inv on true
    left join public.product_packs k on it.pack_uid is not null and k.tenant_id = it.tenant_id and k.uid = it.pack_uid and k.is_active and k.is_sellable
   where it.location_id = p_location
   order by it.sort_order, it.created_at;
end;
$$;
revoke all on function public.sf_items_list(uuid) from public, anon;
grant execute on function public.sf_items_list(uuid) to authenticated;

-- Sellable packs of the location's products, for "Add from my POS".
create or replace function public.sf_pos_packs(p_location uuid, p_barcodes text[])
returns table (uid uuid, product_barcode text, label text, price numeric, units_per_pack integer, already_added boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.sf_can('storefront.items.edit') then raise exception 'forbidden' using errcode = '42501'; end if;
  if public.sf_location_tenant(p_location) is distinct from public.current_tenant_id() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select k.uid, k.product_barcode, public.sf_pack_label(k.name, k.units_per_pack), k.price, k.units_per_pack,
         exists (select 1 from public.storefront_items s where s.location_id = p_location and s.pack_uid = k.uid)
    from public.product_packs k
   where k.tenant_id = public.current_tenant_id() and k.product_barcode = any (p_barcodes) and k.is_active and k.is_sellable
   order by k.product_barcode, k.sort_order;
end;
$$;

revoke all on function public.save_product_packs(text, jsonb, jsonb), public.product_packs_json(text), public.product_pack_history(uuid), public.pack_product_list(text, uuid, integer), public.sf_pos_packs(uuid, text[]) from public, anon;
grant execute on function public.save_product_packs(text, jsonb, jsonb), public.product_packs_json(text), public.product_pack_history(uuid), public.pack_product_list(text, uuid, integer), public.sf_pos_packs(uuid, text[]) to authenticated;
