-- Pack conversion (migration 103): row access across businesses, barcode uniqueness, whole units only,
-- storefront case listings sharing stock with single units. One transaction, rolled back.
begin;
create or replace function pg_temp.become(p_role text, p_claims jsonb) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', coalesce(p_claims::text, ''), true);
  if p_role <> 'postgres' then execute format('set local role %I', p_role); end if;
end $$;
create or replace function pg_temp.fails(p_sql text, p_like text, p_label text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm like p_like or sqlstate = p_like then return; end if;
    raise exception 'FAIL %: got "%" (%)', p_label, sqlerrm, sqlstate;
  end;
  raise exception 'FAIL %: statement succeeded', p_label;
end $$;

do $$
declare
  t1 uuid := '11111111-1111-1111-1111-111111111111'; t2 uuid := '22222222-2222-2222-2222-222222222222';
  loc uuid := 'abababab-0000-0000-0000-0000000000a1';
  reg jsonb := jsonb_build_object('role', 'authenticated', 'kind', 'register', 'tenant_id', t1, 'location_id', loc);
  mgr jsonb := jsonb_build_object('role', 'authenticated', 'kind', 'manager', 'tenant_id', t1, 'employee_uid', 'e1e1e1e1-0000-0000-0000-000000000001');
  other jsonb := jsonb_build_object('role', 'authenticated', 'kind', 'manager', 'tenant_id', t2);
  staff jsonb := jsonb_build_object('role', 'authenticated', 'kind', 'staff', 'tenant_id', t1);
  cust uuid := 'c1c1c1c1-0000-0000-0000-000000000001';
  carton uuid := 'aaaaaaaa-1111-0000-0000-000000000001'; j jsonb; unit_item uuid; case_item uuid; n integer; r record;
begin
  insert into public.locations (id, tenant_id, name) values (loc, t1, 'Pack test store');
  insert into public.inventory_cloud (tenant_id, location_id, barcode, name, price, quantity) values (t1, loc, 'P-1', 'Sparkling Water', 2, 30), (t1, loc, 'P-2', 'Trail Mix', 4, 5);
  insert into public.employees_cloud (uid, tenant_id, name, role) values ('e1e1e1e1-0000-0000-0000-000000000001', t1, 'Pat', 'admin');

  -- register pushes a pack
  perform pg_temp.become('authenticated', reg);
  insert into public.product_packs (uid, tenant_id, product_barcode, name, units_per_pack, barcode, price) values (carton, t1, 'P-1', 'Case', 12, 'C-1', 20);
  perform pg_temp.fails(format('insert into public.product_packs (uid, tenant_id, product_barcode, name, units_per_pack) values (gen_random_uuid(), %L, ''X'', ''Case'', 12)', t2), '42501', 'write into another business');
  perform pg_temp.fails(format('insert into public.product_packs (uid, tenant_id, product_barcode, name, units_per_pack) values (gen_random_uuid(), %L, ''P-1'', ''One'', 1)', t1), '23514', 'pack of one');
  perform pg_temp.fails('delete from public.product_packs', '42501', 'packs are never deleted');

  -- other business, staff sign-in and anonymous see nothing
  perform pg_temp.become('authenticated', other);
  if (select count(*) from public.product_packs) <> 0 then raise exception 'FAIL: other business reads packs'; end if;
  update public.product_packs set price = 1 where uid = carton;
  perform pg_temp.fails('select public.save_product_packs(''P-1'', ''[]'')', 'product_not_found', 'other business saves packs');
  perform pg_temp.become('authenticated', staff);
  if (select count(*) from public.product_packs) <> 0 then raise exception 'FAIL: staff token reads packs'; end if;
  perform pg_temp.fails('select public.save_product_packs(''P-1'', ''[]'')', '42501', 'staff saves packs');
  perform pg_temp.become('anon', null);
  perform pg_temp.fails('select 1 from public.product_packs', '42501', 'anonymous reads packs');
  perform pg_temp.become('authenticated', reg);
  if (select price from public.product_packs where uid = carton) <> 20 then raise exception 'FAIL: other business changed a price'; end if;
  perform pg_temp.fails('select public.save_product_packs(''P-1'', ''[]'')', '42501', 'a register token cannot use the portal editor');

  -- same barcode from two offline registers: newest keeps it, sync never sticks
  insert into public.product_packs (uid, tenant_id, product_barcode, name, units_per_pack, barcode) values ('aaaaaaaa-1111-0000-0000-000000000002', t1, 'P-2', 'Box', 6, 'C-1');
  if (select count(*) from public.product_packs where barcode = 'C-1') <> 1 or (select barcode from public.product_packs where uid = carton) is not null then raise exception 'FAIL: barcode handover'; end if;

  -- portal editor
  perform pg_temp.become('authenticated', mgr);
  perform pg_temp.fails(format('select public.save_product_packs(''P-1'', %L)', '[{"name":"Case","units_per_pack":"2.5"}]'), 'units_invalid%', 'fractional pack');
  perform pg_temp.fails(format('select public.save_product_packs(''P-1'', %L)', '[{"name":"Case","units_per_pack":12,"barcode":"C-1"}]'), 'barcode_in_use%', 'barcode of another pack');
  perform pg_temp.fails(format('select public.save_product_packs(''P-1'', %L)', '[{"name":"Case","units_per_pack":12,"barcode":"P-2"}]'), 'barcode_in_use%', 'barcode of a product');
  perform pg_temp.fails(format('select public.save_product_packs(''P-1'', %L)', '[{"uid":"aaaaaaaa-1111-0000-0000-000000000009","name":"Case","units_per_pack":12},{"name":"Pallet","units_per_pack":100,"inner_pack_uid":"aaaaaaaa-1111-0000-0000-000000000009","inner_qty":10}]'), 'levels_inconsistent%', 'nested levels');
  j := public.save_product_packs('P-1', jsonb_build_array(jsonb_build_object('uid', carton, 'name', 'Case', 'units_per_pack', 12, 'barcode', 'C-9', 'price', 20, 'is_default_receiving', true)), '[{"min_qty":6,"unit_price":1.8}]');
  if jsonb_array_length(j -> 'packs') <> 1 or j -> 'packs' -> 0 ->> 'barcode' <> 'C-9' or jsonb_array_length(j -> 'breaks') <> 1 then raise exception 'FAIL: save_product_packs %', j; end if;

  if (select jsonb_array_length(l.packs) from public.pack_product_list('sparkling') l where l.barcode = 'P-1') <> 1 then raise exception 'FAIL: product list'; end if;
  if (select count(*) from public.pack_product_list('C-9')) <> 1 then raise exception 'FAIL: find an item by its pack barcode'; end if;
  perform pg_temp.become('authenticated', other);
  if (select count(*) from public.pack_product_list() where barcode in ('P-1', 'P-2')) <> 0 then raise exception 'FAIL: product list crosses businesses'; end if;
  perform pg_temp.become('authenticated', reg);
  perform pg_temp.fails('select public.pack_product_list()', '42501', 'register reads portal list');

  -- a sale of one case is 12 base units in the movement
  perform pg_temp.become('authenticated', reg);
  insert into public.stock_movements_cloud (movement_uid, tenant_id, location_id, barcode, delta, reason, pack_uid, pack_qty) values (gen_random_uuid(), t1, loc, 'P-1', -12, 'sale', carton, 1);
  perform pg_temp.become('authenticated', mgr);
  if public.product_pack_history(carton) <> 1 then raise exception 'FAIL: pack history'; end if;

  -- storefront: a case listing and a single listing share one stock
  perform pg_temp.become('postgres', null);
  insert into public.storefront_settings (location_id, tenant_id, enabled, inventory_mode, pickup_hours) values (loc, t1, true, 'pos_sync', '{}')
    on conflict (location_id) do update set enabled = true, inventory_mode = 'pos_sync';
  perform pg_temp.become('authenticated', mgr);
  insert into public.storefront_items (tenant_id, location_id, source, pos_product_id) values (t1, loc, 'pos', 'P-1') returning id into unit_item;
  insert into public.storefront_items (tenant_id, location_id, source, pos_product_id, pack_uid) values (t1, loc, 'pos', 'P-1', carton) returning id into case_item;
  perform pg_temp.fails(format('insert into public.storefront_items (tenant_id, location_id, source, pos_product_id, pack_uid) values (%L, %L, ''pos'', ''P-2'', %L)', t1, loc, carton), 'pack_not_sellable', 'pack of another product');
  select * into r from public.sf_items_list(loc) x where x.id = case_item;
  if r.name <> 'Sparkling Water (Case of 12)' or r.price <> 20 or r.available <> 2 then raise exception 'FAIL: case listing %', r; end if;
  if (select count(*) from public.sf_pos_packs(loc, array['P-1']) where already_added) <> 1 then raise exception 'FAIL: pack picker'; end if;

  perform pg_temp.become('postgres', null);
  insert into public.reservations (id, code, tenant_id, location_id, customer_id, status, payment_mode, age_verified_at_booking, hold_expires_at)
    values ('dddddddd-1111-0000-0000-000000000001', 'PACKTEST', t1, loc, cust, 'new', 'pay_at_pickup', now(), now() + interval '1 hour');
  insert into public.reservation_items (reservation_id, tenant_id, location_id, item_id, pos_product_id, name, unit_price, qty, line_total, pack_uid, units_per_item)
    values ('dddddddd-1111-0000-0000-000000000001', t1, loc, case_item, 'P-1', 'Sparkling Water (Case of 12)', 20, 2, 40, carton, 12);
  if public.sf_item_available(case_item) <> 0 then raise exception 'FAIL: 30 - 24 leaves no full case'; end if;
  if public.sf_item_available(unit_item) <> 6 then raise exception 'FAIL: 30 - 24 leaves 6 singles, got %', public.sf_item_available(unit_item); end if;
  select * into r from public.storefront_menu_v2(loc) x where x.item_id = case_item;
  if r.status <> 'sold_out' or r.price <> 20 then raise exception 'FAIL: menu case row %', r; end if;
end $$;
reset role;
rollback;
select 'ALL PACK TESTS PASSED' as result;
