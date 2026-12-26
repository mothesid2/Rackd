-- Counts and shrink (106): blind entry, comparison, exactly once, permissions, row access, ledger, shrink rows, limits. Rolled back.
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
create or replace function pg_temp.ok(p boolean, p_label text) returns void language plpgsql as $$ begin if p is not true then raise exception 'FAIL %', p_label; end if; end $$;
-- people: 1 owner, 2 manager, 3 and 4 employees in business 1; 9 employee in business 2
create or replace function pg_temp.id(n integer) returns uuid language sql immutable as $$ select ('eeeeeeee-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.staff(n integer, p_confirmed boolean default false) returns void language sql as $$
  select pg_temp.become('authenticated', jsonb_build_object('role', 'authenticated', 'kind', 'staff', 'sv', 1, 'employee_uid', pg_temp.id(n),
    'staff_tenant_id', case when n = 9 then '22222222-2222-2222-2222-222222222222' else '11111111-1111-1111-1111-111111111111' end) || case when p_confirmed then jsonb_build_object('confirmed_at', extract(epoch from now())::bigint) else '{}'::jsonb end);
$$;

create or replace function pg_temp.reg(p_reg text default 'reg-1') returns void language sql as $$
  select pg_temp.become('authenticated', jsonb_build_object('role', 'authenticated', 'kind', 'register', 'tenant_id', '11111111-1111-1111-1111-111111111111', 'location_id', 'abababab-0000-0000-0000-0000000000b1', 'register_id', p_reg)); $$;
create or replace function pg_temp.item(p_session uuid, p_name text) returns uuid language sql as $$ select uid from public.count_session_items where session_uid = p_session and item_name = p_name $$;
create or replace function pg_temp.enter(p_session uuid, p_name text, p_type text, p_units integer) returns void language plpgsql as $$
declare i uuid;
begin perform pg_temp.become('postgres', null); i := pg_temp.item(p_session, p_name); perform pg_temp.staff(2);
  perform public.ct_entry(p_session, jsonb_build_array(jsonb_build_object('uid', gen_random_uuid(), 'item', i, 'type', p_type, 'units', p_units, 'at', clock_timestamp())));
end $$;
create or replace function pg_temp.res(p_session uuid, p_name text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.ct_results(p_session) -> 'items') x where x ->> 'name' = p_name $$;

do $$
declare t1 uuid := '11111111-1111-1111-1111-111111111111'; t2 uuid := '22222222-2222-2222-2222-222222222222'; l1 uuid := 'abababab-0000-0000-0000-0000000000b1'; l2 uuid := 'abababab-0000-0000-0000-0000000000b2';
begin
  insert into public.locations (id, tenant_id, name) values (l1, t1, 'Main Street'), (l2, t2, 'Other store');
  insert into public.employees_cloud (uid, tenant_id, name, role) values (pg_temp.id(1), t1, 'Olive Owner', 'admin'), (pg_temp.id(2), t1, 'Mel Manager', 'manager'), (pg_temp.id(3), t1, 'Sam Staff', 'cashier'), (pg_temp.id(9), t2, 'Zed Other', 'admin');
  insert into public.staff_accounts (tenant_id, employee_uid, email) select tenant_id, uid, 'p' || right(uid::text, 2) || '@example.com' from public.employees_cloud where uid = any (array[pg_temp.id(1), pg_temp.id(2), pg_temp.id(3), pg_temp.id(9)]);
  insert into public.staff_settings (tenant_id, quiet_start, quiet_end) values (t1, '03:00', '03:00');
  insert into public.inventory_cloud (id, tenant_id, location_id, register_id, barcode, name, category, vendor, price, cost, quantity, sku) overriding system value values
    (101, t1, l1, 'reg-1', 'P1', 'Trail Mix', 'Snacks', 'Prairie', 5, 2, 30, null), (102, t1, l1, 'reg-1', 'P2', 'Pretzels', 'Snacks', 'alpine', 3, 1, 12, null), (103, t1, l1, 'reg-1', 'P3', 'Granola', 'snacks', 'Prairie', 2, 0.5, 0, null),
    (104, t1, l1, 'reg-1', 'P4', 'Gum', 'Snacks', null, 1, 0.25, 8, null), (105, t1, l1, 'reg-1', 'P5', 'Water', 'Drinks', 'Clear', 2, 1, 9, null), (106, t1, l1, 'reg-1', 'P6', 'Jerky, all flavors', 'Snacks', 'Prairie', 9, 4, 3, 'JRK');
  insert into public.product_packs (uid, tenant_id, product_barcode, name, units_per_pack, is_default_receiving) values (gen_random_uuid(), t1, 'P1', 'Case', 12, true);
  insert into public.daily_sales_summary (tenant_id, location_id, register_id, business_date, payload) values (t1, l1, 'reg-1', (now() at time zone public.ta_timezone(t1))::date, '{"totals":{"net":200},"by_category":[{"category":"Snacks","qty":1,"revenue":100}]}');
end $$;

-- 1. who may do what, on every function; nothing reads the tables directly
do $$
declare f text; tb text; n integer; s uuid := 'cccccccc-0000-0000-0000-0000000000ff';
begin
  perform pg_temp.staff(3);
  foreach f in array array['ct_sessions()', 'ct_session(''%s'')', 'ct_generate(''%s'', ''abababab-0000-0000-0000-0000000000b1'', ''Snacks'')', 'ct_entry(''%s'', ''[]'')', 'ct_add_item(''%s'', gen_random_uuid(), null, ''x'')', 'ct_submit(''%s'')', 'ct_cancel(''%s'')',
    'ct_results(''%s'')', 'ct_answer(''%s'', ''[]'')', 'ct_shrink(current_date, current_date)', 'ct_settings_save(''{}'')'] loop
    perform pg_temp.fails('select public.' || format(f, s), '42501', 'employee calls ' || f);
  end loop;
  foreach tb in array array['count_sessions', 'count_session_items', 'count_entries', 'count_reviews', 'count_adjustments', 'count_settings'] loop
    execute format('select count(*) from public.%I', tb) into n; perform pg_temp.ok(n = 0, 'staff token reads ' || tb);
  end loop;
  perform pg_temp.fails('select * from public.ct_x_compare(''11111111-1111-1111-1111-111111111111'', gen_random_uuid())', '42501', 'internal function');
  perform pg_temp.staff(2); perform pg_temp.fails('select public.ct_settings_save(''{}'')', '42501', 'limits are for the owner');
  perform pg_temp.reg(); perform pg_temp.fails('select public.ct_sessions()', '42501', 'a register is not a person');
end $$;

-- 2. generate, blind entry, results
do $$
declare s uuid := 'cccccccc-0000-0000-0000-000000000001'; j jsonb; l1 uuid := 'abababab-0000-0000-0000-0000000000b1'; r jsonb; e jsonb; t1 uuid := '11111111-1111-1111-1111-111111111111'; n integer; a jsonb;
begin
  perform pg_temp.staff(2);
  perform pg_temp.fails('select public.ct_generate(gen_random_uuid(), ''abababab-0000-0000-0000-0000000000b1'', ''Nothing here'')', 'no_items', 'empty sheet');
  perform pg_temp.fails('select public.ct_generate(gen_random_uuid(), ''abababab-0000-0000-0000-0000000000b2'', ''Snacks'')', 'location_required', 'other business store');
  j := public.ct_generate(s, l1, 'Snacks');
  perform pg_temp.ok(j -> 'left_out' = '["Jerky, all flavors"]', 'items with variants are named: ' || (j -> 'left_out')::text);
  perform pg_temp.ok((select string_agg(x ->> 'name', ',') from jsonb_array_elements(j -> 'items') x) = 'Pretzels,Granola,Trail Mix,Gum', 'vendor then name, unassigned last, no variant parents: ' || j::text);
  perform pg_temp.ok(j::text !~ 'expected|cost|price|difference|snapshot', 'a counting screen gets no expected number');
  perform pg_temp.ok(j #>> '{items,2,pack_units}' = '12', 'pack size for cases plus loose');
  perform pg_temp.ok(jsonb_array_length(public.ct_generate(s, l1, 'Snacks') -> 'items') = 4 and jsonb_array_length(public.ct_sessions()) = 1, 'generating twice with one id is one count');
  perform pg_temp.fails(format('select public.ct_results(%L)', s), 'not_submitted', 'no results before submitting');
  perform pg_temp.fails(format('select public.ct_submit(%L)', s), 'nothing_counted', 'empty submit');
  perform pg_temp.become('postgres', null);
  update public.count_sessions set snapshot_taken_at = now() - interval '1 hour' where uid = s; update public.count_session_items set snapshot_at = now() - interval '1 hour' where session_uid = s;
  -- sold 4 during the count; 2 more reported late by an offline register but older than the snapshot; 5 sold after counting
  insert into public.stock_movements_cloud (movement_uid, tenant_id, location_id, register_id, barcode, delta, reason, created_at, updated_at) values
    (gen_random_uuid(), t1, l1, 'reg-1', 'P1', -4, 'sale', now() - interval '30 minutes', now() - interval '30 minutes'), (gen_random_uuid(), t1, l1, 'reg-2', 'P1', -2, 'sale', now() - interval '2 hours', now() - interval '20 minutes'),
    (gen_random_uuid(), t1, l1, 'reg-1', 'P1', -50, 'sale', now() - interval '3 hours', now() - interval '3 hours'), (gen_random_uuid(), t1, l1, 'reg-1', 'P1', -5, 'sale', now() + interval '1 hour', now());
  perform pg_temp.staff(2);
  perform pg_temp.fails(format('select public.ct_entry(%L, ''[{"uid":"%s","item":"%s","type":"count","units":1.5}]'')', s, gen_random_uuid(), j #>> '{items,0,uid}'), 'units_invalid', 'whole units only');
  perform pg_temp.fails(format('select public.ct_entry(%L, ''[{"uid":"%s","item":"%s","type":"count","units":1}]'')', s, gen_random_uuid(), gen_random_uuid()), 'item_not_found', 'item of another count');
  perform pg_temp.enter(s, 'Trail Mix', 'count', 20); perform pg_temp.enter(s, 'Trail Mix', 'recount', 23); perform pg_temp.enter(s, 'Pretzels', 'count', 11); perform pg_temp.enter(s, 'Gum', 'count', 8);
  j := public.ct_session(s);
  perform pg_temp.ok(j ->> 'status' = 'counting' and j::text !~ 'expected|difference', 'still blind while counting');
  j := public.ct_add_item(s, 'cccccccc-0000-0000-0000-0000000000a1', 'P5'); perform pg_temp.fails(format('select public.ct_add_item(%L, gen_random_uuid(), ''P5'')', s), 'already_on_sheet', 'same item twice');
  j := public.ct_add_item(s, 'cccccccc-0000-0000-0000-0000000000a2', null, 'New Bar'); perform pg_temp.ok(j #>> '{items,5,placeholder}' = 'true' and j #>> '{items,5,barcode}' like 'COUNT-%', 'placeholder');
  perform pg_temp.enter(s, 'New Bar', 'count', 6);
  perform pg_temp.ok(public.ct_submit(s) ->> 'status' = 'review', 'submitted'); perform public.ct_submit(s);
  r := public.ct_results(s);
  perform pg_temp.ok((r ->> 'not_counted')::integer = 2, 'Granola and Water were not counted');
  e := pg_temp.res(s, 'Trail Mix'); perform pg_temp.ok((e ->> 'expected', e ->> 'counted', e ->> 'difference') = ('24', '23', '-1'), 'recount wins; sales in between are not missing: ' || e::text);
  perform pg_temp.ok(pg_temp.res(s, 'Pretzels') ->> 'difference' = '-1' and pg_temp.res(s, 'Gum') ->> 'difference' = '0' and pg_temp.res(s, 'New Bar') ->> 'difference' = '6', 'one unit is a difference');
  perform pg_temp.enter(s, 'Pretzels', 'recount', 10); perform pg_temp.ok(pg_temp.res(s, 'Pretzels') ->> 'difference' = '-2', 'recount from the results');
  -- answers
  perform pg_temp.staff(1); perform public.ct_settings_save('{"snacks": 1.5}', null); perform pg_temp.fails('select public.ct_settings_save(''{"x": 0}'')', 'threshold_invalid', 'limit of zero');
  perform pg_temp.staff(2);
  a := jsonb_build_array(jsonb_build_object('uid', gen_random_uuid(), 'item', pg_temp.res(s, 'Trail Mix') ->> 'uid', 'answer', 'yes', 'reason', 'suspected_theft', 'note', 'Back room'), jsonb_build_object('uid', gen_random_uuid(), 'item', pg_temp.res(s, 'Pretzels') ->> 'uid', 'answer', 'no'));
  perform pg_temp.ok(public.ct_answer(s, a) = '{"applied":1,"status":"review"}', 'one item left'); perform pg_temp.ok((public.ct_answer(s, a) ->> 'applied')::integer = 0, 'the same answers again change nothing');
  perform pg_temp.ok((public.ct_answer(s, jsonb_build_array(jsonb_build_object('item', pg_temp.res(s, 'Pretzels') ->> 'uid', 'answer', 'yes'))) ->> 'applied')::integer = 0, 'an answer is final');
  perform pg_temp.fails(format('select public.ct_cancel(%L)', s), 'count_closed', 'cannot cancel after an update');
  perform pg_temp.ok(public.ct_answer(s, jsonb_build_array(jsonb_build_object('item', pg_temp.res(s, 'New Bar') ->> 'uid', 'answer', 'yes'))) ->> 'status' = 'completed', 'done when all are answered');
  perform pg_temp.ok(public.ct_session(s) ->> 'approved_by_name' = 'Mel Manager', 'approver'); perform pg_temp.ok(public.ct_sessions() #>> '{0,net_cost}' = '-4.00', 'result in the list: ' || public.ct_sessions()::text);
  perform pg_temp.become('postgres', null);
  perform pg_temp.ok((select quantity from public.inventory_cloud where barcode = 'P1') = 18, 'stock = 23 counted, 5 sold since'); perform pg_temp.ok((select quantity from public.inventory_cloud where barcode = 'P2') = 12, 'No changes nothing');
  perform pg_temp.ok((select count(*) from public.stock_movements_cloud where reason = 'count') = 2 and (select delta from public.stock_movements_cloud where reason = 'count' and barcode = 'P1') = -1, 'one ordinary stock movement each');
  perform pg_temp.ok((select count(*) from public.count_reviews where answered_by = pg_temp.id(2) and source = 'staff_app') = 3, 'every answer is on record');
  perform pg_temp.ok((select count(*) from public.staff_notifications where title = 'Shrink is over your limit') = 2, 'owner and manager told once'); 
  perform pg_temp.fails('delete from public.count_reviews', '%append-only%', 'audit rows stay');
  -- the ledger: the count is a fixed point, also for a sale reported later that happened before it
  insert into public.stock_movements_cloud (movement_uid, tenant_id, location_id, register_id, barcode, delta, reason, created_at) values (gen_random_uuid(), t1, l1, 'reg-3', 'P1', -7, 'sale', now() - interval '40 minutes');
  perform pg_temp.reg(); perform pg_temp.ok((select total from public.location_stock_ledger() where barcode = 'P1' and has_baseline) = 18, 'late old sale'); 
  perform pg_temp.staff(9); perform pg_temp.fails(format('select public.ct_session(%L)', s), 'count_not_found', 'other business'); perform pg_temp.ok(public.ct_sessions() = '[]', 'other business list');
end $$;

-- 3. the same count answered on a register and in the app: one stock change
do $$
declare s uuid := 'cccccccc-0000-0000-0000-000000000002'; i uuid; t1 uuid := '11111111-1111-1111-1111-111111111111'; l1 uuid := 'abababab-0000-0000-0000-0000000000b1'; n integer; r jsonb;
begin
  perform pg_temp.staff(2); perform public.ct_generate(s, l1, 'Drinks'); perform pg_temp.enter(s, 'Water', 'count', 7); perform public.ct_submit(s); i := (pg_temp.res(s, 'Water') ->> 'uid')::uuid;
  perform pg_temp.reg();
  insert into public.count_adjustments (uid, tenant_id, location_id, register_id, session_uid, barcode, item_name, category, delta_units, counted_units, counted_at, unit_cost, posted_at, source) values (i, t1, l1, 'reg-1', s, 'P5', 'Water', 'Drinks', -2, 7, now(), 1, now(), 'pos');
  insert into public.stock_movements_cloud (movement_uid, tenant_id, location_id, register_id, barcode, delta, reason, created_at) values (i, t1, l1, 'reg-1', 'P5', -2, 'count', now());
  perform pg_temp.staff(2); perform pg_temp.ok((public.ct_answer(s, jsonb_build_array(jsonb_build_object('item', i, 'answer', 'yes'))) ->> 'applied')::integer = 0, 'already applied by the register');
  perform pg_temp.reg(); update public.count_sessions set status = 'counting' where uid = s; perform pg_temp.ok((select status from public.count_sessions where uid = s) = 'completed', 'a late status does not reopen it');
  perform pg_temp.become('postgres', null); select count(*) into n from public.stock_movements_cloud where barcode = 'P5' and reason = 'count'; perform pg_temp.ok(n = 1, 'one movement');
  -- a register of another business
  perform pg_temp.become('authenticated', '{"role":"authenticated","kind":"register","tenant_id":"22222222-2222-2222-2222-222222222222","location_id":"abababab-0000-0000-0000-0000000000b2"}');
  perform pg_temp.ok(not exists (select 1 from public.count_sessions) and not exists (select 1 from public.count_session_items) and not exists (select 1 from public.count_adjustments), 'rows of another business');
  perform pg_temp.fails(format('insert into public.count_sessions (uid, tenant_id, location_id, category_name) values (gen_random_uuid(), %L, %L, ''x'')', t1, l1), '42501', 'writing into another business');
end $$;

-- 4. an older count cannot take the same loss twice; cancelled counts post nothing; not_counted, in_stock and random
do $$
declare a uuid := 'cccccccc-0000-0000-0000-000000000003'; b uuid := 'cccccccc-0000-0000-0000-000000000004'; l1 uuid := 'abababab-0000-0000-0000-0000000000b1'; r jsonb; x jsonb;
begin
  perform pg_temp.staff(2); perform public.ct_generate(a, l1, 'Snacks'); perform public.ct_generate(b, l1, 'Snacks'); 
  perform pg_temp.enter(a, 'Gum', 'count', 5); perform pg_temp.enter(b, 'Gum', 'count', 5); perform public.ct_submit(a); perform public.ct_submit(b);
  perform public.ct_answer(b, jsonb_build_array(jsonb_build_object('item', pg_temp.res(b, 'Gum') ->> 'uid', 'answer', 'yes')));
  x := pg_temp.res(a, 'Gum'); perform pg_temp.ok((x ->> 'superseded')::boolean or x ->> 'difference' = '0', 'newer count used: ' || x::text);
  perform pg_temp.ok((public.ct_answer(a, jsonb_build_array(jsonb_build_object('item', x ->> 'uid', 'answer', 'yes'))) ->> 'applied')::integer = 0, 'not taken twice');
  perform pg_temp.ok((select string_agg(i ->> 'name', ',') from jsonb_array_elements(public.ct_generate(gen_random_uuid(), l1, 'Snacks', '{"which":"not_counted","days":30}') -> 'items') i) = 'Granola', 'only what was not counted');
  perform pg_temp.ok(jsonb_array_length(public.ct_generate(gen_random_uuid(), l1, 'Snacks', '{"which":"in_stock"}') -> 'items') = 3, 'in stock');
  perform pg_temp.ok(jsonb_array_length(public.ct_generate('cccccccc-0000-0000-0000-000000000005', l1, 'Snacks', '{"which":"random","sample":2}') -> 'items') = 2, 'random sample');
  perform public.ct_cancel('cccccccc-0000-0000-0000-000000000005'); perform pg_temp.fails('select public.ct_submit(''cccccccc-0000-0000-0000-000000000005'')', 'count_closed', 'cancelled');
end $$;

reset role;
-- 5. shrink rows add up to the adjustments
do $$
declare j jsonb; d date := (now() at time zone public.ta_timezone('11111111-1111-1111-1111-111111111111'))::date; n numeric;
begin
  select sum(delta_units) into n from public.count_adjustments; perform pg_temp.staff(2); j := public.ct_shrink(d, d + 1);
  perform pg_temp.ok((select sum((x ->> 'delta')::numeric) from jsonb_array_elements(j -> 'lines') x) = n, 'lines = adjustments'); perform pg_temp.ok(j #>> '{sales,0,net}' = '200' and j ->> 'open_counts' = '2' and j #>> '{flagged,0,name}' = 'New Bar', 'sales, open counts, items to finish: ' || j::text);
  perform pg_temp.ok(jsonb_array_length(public.ct_shrink(d - 5, d) -> 'lines') = 0, 'outside the range'); perform pg_temp.staff(9); perform pg_temp.ok(public.ct_shrink(d, d + 1) -> 'lines' = '[]', 'other business');
  perform pg_temp.become('postgres', null); insert into public.role_permissions (tenant_id, role, permission_key, is_granted) values ('11111111-1111-1111-1111-111111111111', 'manager', 'view_variance', false);
  perform pg_temp.staff(2); perform pg_temp.fails('select public.ct_results(''cccccccc-0000-0000-0000-000000000001'')', '42501', 'owner switched results off'); perform pg_temp.ok(public.ct_sessions()::text !~ 'net_cost', 'and they are not in the list');
end $$;
reset role;
rollback;
select 'ALL COUNT TESTS PASSED' as result;
