-- Team functions (104, 105): who can do what, time clock rules, edits, pay privacy, alerts, trades, feed, documents. Rolled back.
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

do $$
declare t1 uuid := '11111111-1111-1111-1111-111111111111'; t2 uuid := '22222222-2222-2222-2222-222222222222'; l1 uuid := 'abababab-0000-0000-0000-0000000000b1'; l2 uuid := 'abababab-0000-0000-0000-0000000000b2';
begin
  insert into public.locations (id, tenant_id, name) values (l1, t1, 'Main Street'), (l2, t2, 'Other store');
  insert into public.employees_cloud (uid, tenant_id, name, role) values (pg_temp.id(1), t1, 'Olive Owner', 'admin'), (pg_temp.id(2), t1, 'Mel Manager', 'manager'), (pg_temp.id(3), t1, 'Sam Staff', 'cashier'), (pg_temp.id(4), t1, 'Kit Crew', 'cashier'), (pg_temp.id(9), t2, 'Zed Other', 'cashier');
  insert into public.staff_accounts (tenant_id, employee_uid, email) select tenant_id, uid, 'p' || right(uid::text, 2) || '@example.com' from public.employees_cloud where uid = any (array[pg_temp.id(1), pg_temp.id(2), pg_temp.id(3), pg_temp.id(4), pg_temp.id(9)]);
  insert into public.employee_pay (tenant_id, employee_uid, hourly_rate_cents) values (t1, pg_temp.id(3), 1500), (t1, pg_temp.id(4), 1700);
  insert into public.staff_settings (tenant_id, quiet_start, quiet_end) values (t1, '03:00', '03:00');
end $$;

-- 1. staff tokens reach nothing except the functions; every function refuses a dead sign-in
do $$
declare f record; tb text;
begin
  perform pg_temp.staff(3);
  foreach tb in array array['staff_accounts', 'staff_invites', 'staff_tokens', 'employee_pay', 'time_clock_events', 'staff_devices', 'staff_notifications', 'shifts', 'shift_trades', 'feed_posts', 'feed_audit', 'tax_documents', 'tax_document_access', 'stock_alerts'] loop
    perform pg_temp.fails(format('select 1 from public.%I', tb), '42501', 'staff token reads ' || tb);
  end loop;
  foreach tb in array array['inventory_cloud', 'employees_cloud', 'employee_permissions_cloud', 'transactions_cloud', 'time_clock_cloud', 'time_breaks', 'staff_settings', 'role_permissions', 'daily_sales_summary', 'product_packs', 'time_entries'] loop
    execute format('select count(*) as n from public.%I', tb) into f;
    perform pg_temp.ok(f.n = 0, 'staff token sees rows of ' || tb);
  end loop;
  perform pg_temp.fails('select public.ta_has(''11111111-1111-1111-1111-111111111111'', pg_temp.id(1), ''view_pay_rates'')', '42501', 'helper is not callable');
  perform pg_temp.fails('select public.staff_push_claim()', '42501', 'worker function is not callable');
  perform pg_temp.fails('select public.staff_accept_invite(''x'', ''x'', ''x'')', '42501', 'accept invite is server only');
  perform pg_temp.become('anon', null);
  perform pg_temp.fails('select public.ta_me()', '42501', 'anonymous');
  perform pg_temp.become('authenticated', '{"role":"authenticated","kind":"register","tenant_id":"11111111-1111-1111-1111-111111111111","location_id":"abababab-0000-0000-0000-0000000000b1"}');
  perform pg_temp.fails('select public.ta_people()', '42501', 'a register is not a person');
  perform pg_temp.become('authenticated', jsonb_build_object('role', 'authenticated', 'kind', 'staff', 'sv', 0, 'employee_uid', pg_temp.id(1), 'staff_tenant_id', '11111111-1111-1111-1111-111111111111'));
  perform pg_temp.fails('select public.ta_me()', '42501', 'signed out everywhere');
end $$;

-- 2. permission matrix: each gated function against employee and manager defaults
do $$
declare r record; n integer;
begin
  for r in select * from (values
      ('select public.ta_permissions()', false), ('select public.ta_permission_set(''view_costs'', true, ''manager'')', false), ('select public.ta_settings_save(''{}'')', false),
      ('select public.ta_pay_save(pg_temp.id(4), ''{"hourly_rate_cents":1}'')', false), ('select public.ta_docs(pg_temp.id(4))', false), ('select public.ta_doc_log()', false), ('select public.ta_retention_due()', false),
      ('select public.ta_doc_add(pg_temp.id(4), 2025, ''w2'', ''x'')', false), ('select public.ta_channel_save(null, ''x'')', false),
      ('select public.ta_time_entries(now() - interval ''1 day'', now(), null, true)', true), ('select public.ta_time_edits(now() - interval ''1 day'', now())', true), ('select public.ta_time_review()', true),
      ('select public.ta_inventory()', true), ('select public.ta_categories()', true), ('select public.ta_sales(current_date, current_date)', true), ('select public.ta_templates()', true), ('select public.ta_feed_reports()', true),
      ('select public.ta_shift_save(null, ''abababab-0000-0000-0000-0000000000b1'', now() + interval ''50 days'', now() + interval ''50 days 4 hours'')', true)) v(q, manager_ok) loop
    perform pg_temp.staff(3); perform pg_temp.fails(r.q, '42501', 'employee: ' || r.q);
    perform pg_temp.staff(2);
    if r.manager_ok then execute r.q; else perform pg_temp.fails(r.q, '42501', 'manager: ' || r.q); end if;
  end loop;
end $$;

-- 3. pay privacy
do $$
declare j jsonb;
begin
  perform pg_temp.staff(3);
  perform pg_temp.ok((public.ta_my_pay() ->> 'hourly_rate_cents')::int = 1500, 'own rate');
  perform pg_temp.ok(not (public.ta_people()::text like '%rate%') and not (public.ta_people()::text like '%@%'), 'employee sees names only');
  perform pg_temp.fails('select public.ta_time_entries(now() - interval ''1 day'', now(), pg_temp.id(4))', '42501', 'employee reads a coworker''s hours');
  perform pg_temp.staff(2);
  perform pg_temp.ok(not (public.ta_people()::text like '%rate%'), 'manager has no pay without a grant');
  perform pg_temp.become('authenticated', '{"role":"authenticated","kind":"manager","tenant_id":"11111111-1111-1111-1111-111111111111","employee_uid":"eeeeeeee-0000-0000-0000-000000000002"}');
  perform pg_temp.fails('insert into public.employee_permissions_cloud (uid, tenant_id, employee_uid, permission_key, is_granted) values (gen_random_uuid(), ''11111111-1111-1111-1111-111111111111'', pg_temp.id(2), ''view_pay_rates'', true)', '42501', 'manager grants themself pay access');
  perform pg_temp.fails('update public.employees_cloud set role = ''admin'' where uid = pg_temp.id(2)', '42501', 'manager promotes themself');
  perform pg_temp.fails('update public.employees_cloud set name = ''x'' where uid = pg_temp.id(1)', '42501', 'manager changes the owner row');
  update public.employees_cloud set name = 'Kit Crew' where uid = pg_temp.id(4);
  perform pg_temp.become('authenticated', '{"role":"authenticated","kind":"register","tenant_id":"11111111-1111-1111-1111-111111111111","location_id":"abababab-0000-0000-0000-0000000000b1"}');
  insert into public.employee_permissions_cloud (uid, tenant_id, location_id, employee_uid, permission_key, is_granted) values (gen_random_uuid(), '11111111-1111-1111-1111-111111111111', 'abababab-0000-0000-0000-0000000000b1', pg_temp.id(2), 'view_pay_rates', true);
  perform pg_temp.staff(2);
  perform pg_temp.ok(not (public.ta_people()::text like '%rate%'), 'a register cannot hand out pay access');
  perform pg_temp.staff(1);
  perform public.ta_permission_set('view_pay_rates', true, null, pg_temp.id(2));
  perform public.ta_permission_set('view_pay_rates', true, 'employee');
  perform pg_temp.staff(2);
  perform pg_temp.ok(public.ta_people()::text like '%hourly_rate_cents%', 'manager after the owner grants it');
  perform pg_temp.staff(3);
  perform pg_temp.ok(not (public.ta_people()::text like '%rate%'), 'an employee can never hold it');
  perform pg_temp.staff(1);
  perform public.ta_permission_set('view_pay_rates', null, null, pg_temp.id(2));
  perform public.ta_pay_save(pg_temp.id(3), '{"hourly_rate_cents":1600,"deductions":[{"name":"Uniform","kind":"flat","amount":5}]}');
  perform pg_temp.fails('select public.ta_pay_save(pg_temp.id(9), ''{"hourly_rate_cents":1}'')', 'employee_not_found', 'other business pay');
  perform pg_temp.fails('select public.ta_pay_save(pg_temp.id(3), ''{"deductions":[{"name":"x","kind":"percent","amount":101}]}'')', 'deduction_invalid', 'over 100 percent');
  perform pg_temp.staff(3);
  j := public.ta_my_pay();
  perform pg_temp.ok((j ->> 'hourly_rate_cents')::int = 1600 and jsonb_array_length(j -> 'deductions') = 1, 'saved pay');
  perform pg_temp.staff(1); perform public.ta_settings_save('{"show_estimated_pay":false}');
  perform pg_temp.staff(3); perform pg_temp.ok(not (public.ta_my_pay() ? 'hourly_rate_cents'), 'owner turned estimates off');
  perform pg_temp.staff(1); perform public.ta_settings_save('{"show_estimated_pay":true}');
end $$;

-- 4. clock: one open entry, exactly once, offline, breaks, others
do $$
declare j jsonb; k jsonb; e1 uuid := gen_random_uuid(); v uuid; n integer;
begin
  perform pg_temp.staff(3);
  j := public.ta_clock('in', e1); k := public.ta_clock('in', e1);
  perform pg_temp.ok(j = k and (j ->> 'ok')::boolean, 'same punch twice gives the same answer');
  perform pg_temp.ok(public.ta_clock('in', gen_random_uuid()) ->> 'error' = 'already_clocked_in', 'double clock-in');
  perform pg_temp.ok((public.ta_clock('break_start', gen_random_uuid()) ->> 'ok')::boolean, 'break start');
  perform pg_temp.ok(public.ta_clock('break_start', gen_random_uuid()) ->> 'error' = 'already_on_break', 'second break');
  perform pg_temp.ok((public.ta_clock('out', gen_random_uuid()) ->> 'ok')::boolean, 'out');
  perform pg_temp.ok(public.ta_clock('out', gen_random_uuid()) ->> 'error' = 'not_clocked_in', 'out twice');
  j := public.ta_time_entries(now() - interval '1 day', now() + interval '1 minute');
  perform pg_temp.ok(jsonb_array_length(j) = 1 and j -> 0 -> 'breaks' -> 0 ->> 'end' is not null, 'clocking out ends the break');
  perform pg_temp.fails('select public.ta_clock(''in'', gen_random_uuid(), pg_temp.id(4))', '42501', 'employee clocks a coworker');
  perform pg_temp.fails('select public.ta_entry_edit(null, ''forgot'', now() - interval ''3 hours'', now(), pg_temp.id(3))', '42501', 'employee edits time');
  -- offline: device time kept, clock skew flagged
  j := public.ta_clock('in', gen_random_uuid(), null, now() - interval '30 hours', now() - interval '20 minutes');
  perform pg_temp.ok((j ->> 'ok')::boolean and j -> 'flags' ? 'offline' and j -> 'flags' ? 'clock_skew' and (j ->> 'at')::timestamptz = now() - interval '30 hours', 'offline punch');
  j := public.ta_time_entries(now() - interval '40 hours', now());
  perform pg_temp.ok(j -> 0 -> 'flags' ? 'forgotten' and j -> 0 ->> 'clock_out' is null, 'left open too long is flagged, not closed');
  j := public.ta_clock('in', gen_random_uuid(), null, now() - interval '29 hours', now());
  perform pg_temp.ok(j ->> 'error' = 'already_clocked_in', 'offline double in');
  j := public.ta_clock('out', gen_random_uuid(), null, now() - interval '26 hours', now());
  perform pg_temp.ok((j ->> 'ok')::boolean, 'offline out');

  perform pg_temp.staff(2);
  perform pg_temp.ok(jsonb_array_length(public.ta_time_review() -> 'punches') = 1, 'a punch that did not fit waits for a manager');
  perform pg_temp.ok((public.ta_clock('in', gen_random_uuid(), pg_temp.id(4)) ->> 'ok')::boolean, 'manager clocks someone in');
  perform pg_temp.fails('select public.ta_clock(''in'', gen_random_uuid(), pg_temp.id(9))', 'employee_not_found', 'other business');
  j := public.ta_time_entries(now() - interval '1 day', now() + interval '1 minute', null, true);
  v := (select (x ->> 'uid')::uuid from jsonb_array_elements(j) x where x ->> 'employee_uid' = pg_temp.id(4)::text);
  perform pg_temp.fails(format('select public.ta_entry_edit(%L, '' '', now() - interval ''2 hours'', now())', v), 'reason_required', 'edit without a reason');
  perform pg_temp.fails(format('select public.ta_entry_edit(%L, ''fix'', now(), now() - interval ''2 hours'')', v), 'out_before_in', 'out before in');
  perform public.ta_entry_edit(v, 'Forgot to clock in', now() - interval '5 hours', now() - interval '1 hour', null, null, false, jsonb_build_array(jsonb_build_object('start', now() - interval '3 hours', 'end', now() - interval '150 minutes')));
  perform pg_temp.fails('select public.ta_entry_edit(null, ''add it'', now() - interval ''4 hours'', now() - interval ''3 hours'', pg_temp.id(4))', 'overlaps_entry', 'overlapping entry');
  perform pg_temp.fails('select public.ta_entry_edit(null, ''add it'', now() - interval ''4 hours'', now() - interval ''3 hours'', pg_temp.id(2))', '42501', 'manager edits own time');
  j := public.ta_time_edits(now() - interval '1 minute', now() + interval '1 minute');
  perform pg_temp.ok(jsonb_array_length(j) = 1 and j -> 0 ->> 'reason' = 'Forgot to clock in' and j -> 0 ->> 'edited_by_name' = 'Mel Manager' and j -> 0 -> 'old_value' ? 'clock_in', 'audit row');
  perform pg_temp.staff(4);
  j := public.ta_time_entries(now() - interval '1 day', now());
  perform pg_temp.ok((j -> 0 ->> 'edited')::boolean, 'the employee sees the edited marker');
  -- an older portal writing the table directly still leaves a trace, and the trace cannot be changed
  perform pg_temp.become('authenticated', '{"role":"authenticated","kind":"manager","tenant_id":"11111111-1111-1111-1111-111111111111","employee_uid":"eeeeeeee-0000-0000-0000-000000000002"}');
  update public.time_clock_cloud set clock_out = now() - interval '30 minutes' where uid = v;
  perform pg_temp.become('postgres', null);
  perform pg_temp.ok((select count(*) from public.time_entry_edits where entry_uid = v) = 2, 'direct edit is audited');
  perform pg_temp.fails(format('delete from public.time_entry_edits where entry_uid = %L', v), '%append-only%', 'audit is append-only');
end $$;

-- 5. invites and tokens
do $$
declare j jsonb;
begin
  perform pg_temp.staff(2);
  perform pg_temp.fails('select public.ta_invite(pg_temp.id(1), ''a@example.com'')', '42501', 'manager invites the owner');
  perform pg_temp.fails('select public.ta_invite(pg_temp.id(3), ''p04@example.com'')', 'email_in_use', 'someone else''s email');
  j := public.ta_invite(pg_temp.id(3), 'New@Example.com');
  perform pg_temp.become('postgres', null);
  perform pg_temp.ok(not exists (select 1 from public.staff_invites where code_hash like '%' || replace(j ->> 'code', '-', '') || '%'), 'only the hash is stored');
  perform pg_temp.fails(format('select public.staff_accept_invite(%L, ''wrong@example.com'', ''h'')', j ->> 'code'), 'invite_invalid', 'wrong email');
  perform public.staff_accept_invite(lower(j ->> 'code'), 'new@example.com', 'hash');
  perform pg_temp.fails(format('select public.staff_accept_invite(%L, ''new@example.com'', ''h'')', j ->> 'code'), 'invite_invalid', 'code used twice');
  perform pg_temp.staff(3);
  perform pg_temp.fails('select public.ta_me()', '42501', 'a new password signs old devices out');
  perform pg_temp.become('postgres', null);
  update public.staff_accounts set session_version = 1 where employee_uid = pg_temp.id(3);
  insert into public.staff_tokens (token_hash, kind, tenant_id, employee_uid, expires_at) values (public.ta_hash('r1'), 'refresh', '11111111-1111-1111-1111-111111111111', pg_temp.id(3), now() + interval '1 day');
  perform pg_temp.ok(public.staff_use_token('r1', 'refresh') is not null and public.staff_use_token('r1', 'refresh') is not null, 'a lost reply can be retried');
  update public.staff_tokens set used_at = now() - interval '5 minutes' where token_hash = public.ta_hash('r1');
  perform pg_temp.ok(public.staff_use_token('r1', 'refresh') is null, 'a copied token is refused');
  perform pg_temp.ok((select session_version from public.staff_accounts where employee_uid = pg_temp.id(3)) = 2, 'a copied token signs the person out');
  update public.staff_accounts set session_version = 1 where employee_uid = pg_temp.id(3);
end $$;

-- 6. stock alerts: once at the reorder point, once at zero, nothing in between
do $$
declare t1 uuid := '11111111-1111-1111-1111-111111111111'; l1 uuid := 'abababab-0000-0000-0000-0000000000b1'; n integer; q integer; j jsonb;
begin
  perform pg_temp.become('postgres', null);
  insert into public.inventory_cloud (tenant_id, location_id, barcode, name, category, price, cost, quantity, reorder_point) values (t1, l1, 'S-1', 'Trail Mix', 'Snacks', 4, 2, 12, 10), (t1, l1, 'S-2', 'Imported Low', 'Snacks', 4, 2, 1, 10);
  foreach q in array array[11, 10, 9, 8, 0, 0] loop update public.inventory_cloud set quantity = q where barcode = 'S-1'; end loop;
  select count(*) into n from public.staff_notifications where topic = 'stock' and employee_uid = pg_temp.id(2);
  perform pg_temp.ok(n = 2, 'one low alert and one zero alert, got ' || n);
  perform pg_temp.ok((select count(*) from public.staff_notifications where employee_uid = pg_temp.id(3) and topic = 'stock') = 0, 'employees without the permission get none');
  perform pg_temp.ok(exists (select 1 from public.staff_notifications where body = 'Low stock: Trail Mix' and link like '/inventory/%/S-1'), 'plain text and a link');
  perform pg_temp.ok((select count(*) from public.staff_push_claim() where topic = 'stock' and jsonb_array_length(devices) = 0) = 4, 'owner and manager pushes are claimed');
  perform pg_temp.ok((select count(*) from public.staff_push_claim()) = 0, 'claimed once');
  perform pg_temp.staff(2);
  j := public.ta_inventory(null, 'trail');
  perform pg_temp.ok(j -> 0 ->> 'level' = 'zero' and not (j -> 0 ? 'cost'), 'inventory without costs');
  perform pg_temp.staff(1);
  perform pg_temp.ok(public.ta_inventory(null, 'trail') -> 0 ? 'cost', 'owner sees costs');
end $$;

-- 7. schedule and trades
do $$
declare l1 uuid := 'abababab-0000-0000-0000-0000000000b1'; d timestamptz := ((date '2027-03-01') + time '09:00') at time zone 'America/Chicago'; a uuid; b uuid; x uuid; o uuid; j jsonb; i integer; tpl uuid;
begin
  perform pg_temp.staff(2);
  a := public.ta_shift_save(null, l1, d, d + interval '8 hours', pg_temp.id(3), 'Register');
  perform pg_temp.fails(format('select public.ta_shift_save(null, %L, %L, %L, pg_temp.id(3))', l1, d + interval '1 hour', d + interval '2 hours'), 'shift_conflict', 'double booking');
  b := public.ta_shift_save(null, l1, d + interval '2 hours', d + interval '5 hours', pg_temp.id(4));
  perform pg_temp.staff(4);
  perform pg_temp.fails(format('select public.ta_trade_request(%L)', a), '42501', 'offering someone else''s shift');
  perform pg_temp.staff(3);
  x := public.ta_trade_request(a, pg_temp.id(4), 'Dentist');
  perform pg_temp.fails(format('select public.ta_trade_accept(%L)', x), '42501', 'accepting your own offer');
  perform pg_temp.staff(4); perform public.ta_trade_accept(x);
  perform pg_temp.fails(format('select public.ta_trade_decide(%L, true)', x), '42501', 'employee approves');
  perform pg_temp.staff(2);
  j := public.ta_trade_decide(x, true);
  perform pg_temp.ok(not (j ->> 'ok')::boolean and j -> 'warnings' ? 'overlap', 'overlap blocks approval');
  perform public.ta_shift_delete(b);
  for i in 1..5 loop b := public.ta_shift_save(null, l1, d + make_interval(days => i), d + make_interval(days => i, hours => 8), pg_temp.id(4)); end loop;
  j := public.ta_trade_decide(x, true);
  perform pg_temp.ok(j -> 'warnings' ? 'overtime', 'more than 40 hours in the week blocks approval');
  perform public.ta_shift_delete(b);
  perform pg_temp.ok((public.ta_trade_decide(x, true) ->> 'ok')::boolean, 'approved');
  perform pg_temp.staff(4);
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(public.ta_schedule(d, d + interval '1 day') -> 'shifts') s where s ->> 'employee_uid' = pg_temp.id(4)::text and s ->> 'uid' = a::text), 'the shift moved');
  perform pg_temp.staff(3);
  perform pg_temp.ok((select count(*) from jsonb_array_elements(public.ta_inbox()) m where m ->> 'title' in ('New shift', 'Trade accepted', 'Trade approved')) = 3, 'each step is notified');
  perform pg_temp.staff(2);
  tpl := public.ta_template_save('Usual week', date '2027-03-01');
  -- the copied week crosses the change to summer time: 9 AM stays 9 AM
  perform pg_temp.ok((public.ta_template_apply(tpl, date '2027-03-15') ->> 'added')::int = 5, 'template copies the week');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(public.ta_schedule(d + interval '13 days', d + interval '15 days') -> 'shifts') s where (s ->> 'start')::timestamptz at time zone 'America/Chicago' = timestamp '2027-03-15 09:00'), '9 AM local after the clock change');
  perform pg_temp.staff(9);
  perform pg_temp.ok(jsonb_array_length(public.ta_schedule(d, d + interval '30 days') -> 'shifts') = 0, 'another business sees no shifts');
end $$;

-- 8. feed
do $$
declare g uuid; m uuid; p uuid; r uuid; c jsonb;
begin
  perform pg_temp.staff(2); c := public.ta_feed_channels();
  g := (select (x ->> 'id')::uuid from jsonb_array_elements(c) x where x ->> 'kind' = 'general'); m := (select (x ->> 'id')::uuid from jsonb_array_elements(c) x where x ->> 'kind' = 'managers');
  p := public.ta_feed_post(g, 'Inventory night on Friday', null, null, true, true);
  perform pg_temp.staff(3);
  perform pg_temp.ok(jsonb_array_length(public.ta_feed_channels()) = 2, 'no managers channel for employees');
  perform pg_temp.fails(format('select public.ta_feed(%L)', m), '42501', 'managers channel');
  perform pg_temp.fails(format('select public.ta_feed_post(%L, ''hi'')', g), '42501', 'employees reply, they do not start posts');
  r := public.ta_feed_post(g, 'I can help', p);
  perform public.ta_feed_action(p, 'ack');
  perform pg_temp.fails(format('select public.ta_feed_action(%L, ''delete'')', p), '42501', 'deleting someone else''s post');
  perform pg_temp.fails('select public.ta_dm_open(pg_temp.id(4))', 'dms_off', 'direct messages are off by default');
  perform pg_temp.staff(4); perform public.ta_feed_action(r, 'report', 'Rude'); perform public.ta_block(pg_temp.id(3));
  perform pg_temp.ok(jsonb_array_length(public.ta_feed(g, null, p)) = 0, 'blocked person''s replies are gone');
  perform pg_temp.staff(2);
  perform pg_temp.ok(jsonb_array_length(public.ta_feed_reports()) = 1, 'report reaches managers');
  perform public.ta_feed_action(r, 'hide');
  perform pg_temp.ok(jsonb_array_length(public.ta_feed_reports()) = 0, 'hiding settles the report');
  perform pg_temp.staff(9); perform pg_temp.fails(format('select public.ta_feed(%L)', g), '42501', 'another business feed');
  perform pg_temp.become('postgres', null);
  perform pg_temp.ok((select count(*) from public.feed_audit where post_id = r and action = 'hide' and body = 'I can help') = 1, 'moderation keeps a record');
end $$;

-- 9. tax documents
do $$
declare d uuid; t1 text := '11111111-1111-1111-1111-111111111111';
begin
  perform pg_temp.staff(1);
  perform pg_temp.fails('select public.ta_doc_add(pg_temp.id(3), 2025, ''w2'', ''22222222-2222-2222-2222-222222222222/x.pdf'')', 'path_invalid', 'path of another business');
  d := public.ta_doc_add(pg_temp.id(3), 2025, 'w2', t1 || '/' || pg_temp.id(3) || '/a.pdf');
  perform pg_temp.staff(3);
  perform pg_temp.ok(jsonb_array_length(public.ta_docs()) = 1 and not (public.ta_docs()::text like '%.pdf%'), 'own list, no path');
  perform pg_temp.fails(format('select public.ta_doc_open(%L)', d), 'confirm_sign_in', 'needs a fresh confirmation');
  perform pg_temp.staff(3, true); perform pg_temp.ok(public.ta_doc_open(d) like '%/a.pdf', 'opens after confirming');
  perform pg_temp.staff(4, true); perform pg_temp.fails(format('select public.ta_doc_open(%L)', d), '42501', 'coworker');
  perform pg_temp.staff(2, true); perform pg_temp.fails(format('select public.ta_doc_open(%L)', d), '42501', 'manager');
  perform pg_temp.staff(9, true); perform pg_temp.fails(format('select public.ta_doc_open(%L)', d), '42501', 'another business');
  perform pg_temp.staff(1, true); perform public.ta_doc_open(d);
  perform pg_temp.ok((select count(*) from jsonb_array_elements(public.ta_doc_log()) x where x ->> 'action' = 'open') = 2, 'every opening is logged');
end $$;

-- 10. sales rows come from a register once per day, and deleting an account keeps time records
do $$
declare j jsonb;
begin
  perform pg_temp.become('authenticated', '{"role":"authenticated","kind":"register","tenant_id":"11111111-1111-1111-1111-111111111111","location_id":"abababab-0000-0000-0000-0000000000b1"}');
  for i in 1..2 loop
    insert into public.daily_sales_summary (tenant_id, location_id, register_id, business_date, payload) values ('11111111-1111-1111-1111-111111111111', 'abababab-0000-0000-0000-0000000000b1', 'r1', current_date, jsonb_build_object('net', i))
      on conflict (tenant_id, location_id, register_id, business_date) do update set payload = excluded.payload;
  end loop;
  perform pg_temp.staff(2); j := public.ta_sales(current_date, current_date);
  perform pg_temp.ok(jsonb_array_length(j) = 1 and j -> 0 -> 'payload' ->> 'net' = '2', 'one row per register and day');
  perform pg_temp.staff(9); perform pg_temp.fails('select public.ta_sales(current_date, current_date)', '42501', 'employee of another business');
  perform pg_temp.staff(3); perform public.ta_account_delete();
  perform pg_temp.fails('select public.ta_me()', '42501', 'sign-in is gone');
  perform pg_temp.become('postgres', null);
  perform pg_temp.ok(exists (select 1 from public.time_clock_cloud where employee_uid = pg_temp.id(3)) and not exists (select 1 from public.staff_accounts where employee_uid = pg_temp.id(3)), 'time records stay');
end $$;
reset role;
rollback;
select 'ALL TEAM TESTS PASSED' as result;
