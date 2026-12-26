-- Demo business for the Rackd Staff app: store review sign-ins, screenshots and local development.
-- Neutral products only (snacks, drinks, phone accessories). Safe to run again: it replaces its own rows and nothing else.
-- Set the reviewer password on the next line before running it on a real project. It stops if you do not.
select set_config('demo.password', 'CHANGE-ME', false);

do $$
declare
  t uuid := 'de300000-0000-4000-8000-000000000001'; l1 uuid := 'de300000-0000-4000-8000-0000000000a1'; l2 uuid := 'de300000-0000-4000-8000-0000000000a2';
  pw text := current_setting('demo.password'); u uuid; r record; d integer; e uuid; v_start timestamptz; day0 date := (now() at time zone 'America/Chicago')::date; ws date; c uuid; p uuid; payload jsonb;
  id_owner uuid := 'de300000-0000-4000-8000-000000000011'; id_mgr uuid := 'de300000-0000-4000-8000-000000000012'; id_emp uuid := 'de300000-0000-4000-8000-000000000013'; id_ana uuid := 'de300000-0000-4000-8000-000000000014'; id_lee uuid := 'de300000-0000-4000-8000-000000000015';
begin
  if pw = 'CHANGE-ME' or length(pw) < 10 then raise exception 'Set demo.password at the top of this file (10 characters or more)'; end if;
  -- start clean: only rows of the demo business
  alter table public.time_entry_edits disable trigger trg_time_entry_edits_immutable;
  alter table public.feed_audit disable trigger trg_feed_audit_immutable;
  delete from public.time_entry_edits where tenant_id = t; delete from public.feed_audit where tenant_id = t;
  alter table public.time_entry_edits enable trigger trg_time_entry_edits_immutable;
  alter table public.feed_audit enable trigger trg_feed_audit_immutable;
  delete from public.time_breaks where tenant_id = t; delete from public.time_clock_events where tenant_id = t; delete from public.time_clock_cloud where tenant_id = t;
  delete from public.shift_trades where tenant_id = t; delete from public.shifts where tenant_id = t; delete from public.shift_templates where tenant_id = t;
  delete from public.feed_reports where tenant_id = t; delete from public.feed_acks where tenant_id = t; delete from public.feed_mutes where tenant_id = t; delete from public.feed_blocks where tenant_id = t;
  delete from public.feed_posts where tenant_id = t and parent_id is not null; delete from public.feed_posts where tenant_id = t; delete from public.feed_channels where tenant_id = t;
  delete from public.staff_notifications where tenant_id = t; delete from public.stock_alerts where tenant_id = t; delete from public.inventory_cloud where tenant_id = t; delete from public.product_packs where tenant_id = t;
  delete from public.daily_sales_summary where tenant_id = t; delete from public.employee_pay where tenant_id = t; delete from public.staff_tokens where tenant_id = t; delete from public.staff_accounts where tenant_id = t;

  insert into public.locations (id, tenant_id, name, timezone) values (l1, t, 'Main Street', 'America/Chicago'), (l2, t, 'Lakeside', 'America/Chicago') on conflict (id) do nothing;
  insert into public.employees_cloud (uid, tenant_id, location_id, username, name, role) values
    (id_owner, t, l1, 'demo.owner', 'Olivia Hart', 'admin'), (id_mgr, t, l1, 'demo.manager', 'Marcus Reed', 'manager'), (id_emp, t, l1, 'demo.employee', 'Sam Porter', 'cashier'),
    (id_ana, t, l1, 'demo.ana', 'Ana Flores', 'cashier'), (id_lee, t, l1, 'demo.lee', 'Lee Tran', 'cashier') on conflict (tenant_id, uid) do nothing;
  insert into public.staff_settings (tenant_id, pay_period_type, pay_period_anchor) values (t, 'biweekly', date '2026-01-05') on conflict (tenant_id) do nothing;
  for r in select * from (values (id_owner, 'owner.demo@r4ckd.net'), (id_mgr, 'manager.demo@r4ckd.net'), (id_emp, 'employee.demo@r4ckd.net')) x(id, mail) loop
    insert into public.staff_accounts (tenant_id, employee_uid, email, password_hash) values (t, r.id, r.mail, extensions.crypt(pw, extensions.gen_salt('bf', 10)));
  end loop;
  insert into public.employee_pay (tenant_id, employee_uid, hourly_rate_cents, deductions) values (t, id_mgr, 2400, '[]'), (t, id_emp, 1650, '[{"name":"Health plan","kind":"flat","amount":35},{"name":"Retirement","kind":"percent","amount":3}]'), (t, id_ana, 1600, '[]'), (t, id_lee, 1575, '[]');

  -- three weeks of hours, one of them corrected by the manager
  for d in 1..21 loop
    for r in select * from (values (id_emp, 9, 8.0), (id_ana, 12, 7.5), (id_lee, 15, 6.0), (id_mgr, 8, 8.5)) x(id, h, len) loop
      continue when (d + r.h) % 7 in (0, 3);
      e := gen_random_uuid(); v_start := ((day0 - d) + make_time(r.h, (d * 7) % 13, 0)) at time zone 'America/Chicago';
      insert into public.time_clock_cloud (uid, tenant_id, location_id, register_id, employee_uid, employee_name, clock_in, clock_out, source) values (e, t, l1, 'demo', r.id, (select name from public.employees_cloud where tenant_id = t and uid = r.id), v_start, v_start + make_interval(mins => (r.len * 60)::integer), case when d % 2 = 0 then 'pos' else 'staff_app' end);
      insert into public.time_breaks (uid, tenant_id, location_id, register_id, entry_uid, start_at, end_at) values (gen_random_uuid(), t, l1, 'demo', e, v_start + interval '3 hours 30 minutes', v_start + interval '4 hours');
      if r.id = id_emp and p is null then p := e; insert into public.time_entry_edits (tenant_id, location_id, entry_uid, employee_uid, edited_by, edited_by_name, old_value, new_value, reason) values (t, l1, e, r.id, id_mgr, 'Marcus Reed', '{}', '{}', 'Forgot to clock out'); update public.time_clock_cloud set edited_at = now() where tenant_id = t and uid = e; end if;
    end loop;
  end loop;

  -- this week and the next two
  ws := public.ta_week_start(t, day0);
  for d in 0..20 loop
    for r in select * from (values (id_emp, 9, 17), (id_ana, 12, 20), (id_lee, 14, 21), (id_mgr, 8, 16)) x(id, h, z) loop
      continue when (d + r.h) % 7 in (1, 4);
      insert into public.shifts (tenant_id, location_id, employee_uid, start_at, end_at, role_label) values (t, l1, r.id, ((ws + d) + make_time(r.h, 0, 0)) at time zone 'America/Chicago', ((ws + d) + make_time(r.z, 0, 0)) at time zone 'America/Chicago', case when r.id = id_mgr then 'Shift lead' when r.h = 12 then 'Stocking' else 'Front counter' end);
    end loop;
  end loop;
  insert into public.shifts (tenant_id, location_id, start_at, end_at, role_label) values (t, l1, ((day0 + 4) + time '16:00') at time zone 'America/Chicago', ((day0 + 4) + time '20:00') at time zone 'America/Chicago', 'Front counter');
  insert into public.shift_trades (tenant_id, shift_uid, requested_by, note) select t, s.uid, id_ana, 'Family dinner that night' from public.shifts s where s.tenant_id = t and s.employee_uid = id_ana and s.start_at > now() + interval '2 days' order by s.start_at limit 1;

  insert into public.inventory_cloud (id, tenant_id, location_id, register_id, barcode, name, category, vendor, price, cost, quantity, reorder_point) overriding system value
  select 900000 + row_number() over (), t, l1, 'demo', x.b, x.n, x.c, x.v, x.p, x.k, x.q, x.o from (values
    ('850001000011', 'Trail Mix 8 oz', 'Snacks', 'Prairie Snack Co', 4.99, 2.35, 34, 12), ('850001000028', 'Sea Salt Pretzels', 'Snacks', 'Prairie Snack Co', 2.49, 1.05, 9, 12), ('850001000035', 'Granola Bar, Honey', 'Snacks', 'Prairie Snack Co', 1.79, 0.72, 96, 24),
    ('850001000042', 'Dark Chocolate Bar', 'Snacks', 'Prairie Snack Co', 3.25, 1.60, 0, 10), ('850002000010', 'Sparkling Water, Lime', 'Drinks', 'Clearwater Drinks', 1.99, 0.80, 72, 24), ('850002000027', 'Cold Brew Coffee 12 oz', 'Drinks', 'Clearwater Drinks', 3.99, 1.95, 18, 12),
    ('850002000034', 'Orange Juice 16 oz', 'Drinks', 'Clearwater Drinks', 3.49, 1.70, 11, 12), ('850003000019', 'USB-C Charger 20 W', 'Phone accessories', 'Northline Mobile', 14.99, 6.20, 22, 6), ('850003000026', 'Charging Cable 6 ft', 'Phone accessories', 'Northline Mobile', 9.99, 2.80, 41, 10),
    ('850003000033', 'Car Phone Mount', 'Phone accessories', 'Northline Mobile', 12.99, 5.10, 7, 4), ('850003000040', 'Wired Earbuds', 'Phone accessories', 'Northline Mobile', 11.49, 4.35, 15, 6), ('850003000057', 'Screen Cleaning Kit', 'Phone accessories', null, 6.99, 2.40, 13, 5)) x(b, n, c, v, p, k, q, o);
  insert into public.product_packs (uid, tenant_id, product_barcode, name, units_per_pack, is_default_receiving) values (gen_random_uuid(), t, '850001000035', 'Box', 24, true), (gen_random_uuid(), t, '850002000010', 'Case', 24, true), (gen_random_uuid(), t, '850001000011', 'Case', 12, true);

  insert into public.feed_channels (tenant_id, kind, name) values (t, 'announcements', 'Announcements'), (t, 'general', 'General'), (t, 'managers', 'Managers only');
  select id into c from public.feed_channels where tenant_id = t and kind = 'announcements';
  insert into public.feed_posts (tenant_id, channel_id, author_uid, author_name, body, is_pinned, needs_ack, created_at) values (t, c, id_owner, 'Olivia Hart', 'We close at 6 PM on Sunday for the inventory count. Please confirm you have seen this.', true, true, now() - interval '1 day'),
    (t, c, id_mgr, 'Marcus Reed', 'New phone accessories are on the wall by the register.', false, false, now() - interval '3 hours');
  select id into c from public.feed_channels where tenant_id = t and kind = 'general';
  insert into public.feed_posts (tenant_id, channel_id, author_uid, author_name, body, created_at) values (t, c, id_mgr, 'Marcus Reed', 'Great job on Saturday, everyone. Cold drinks sold out twice.', now() - interval '2 days') returning id into p;
  insert into public.feed_posts (tenant_id, channel_id, parent_id, author_uid, author_name, body, created_at) values (t, c, p, id_ana, 'Ana Flores', 'I moved a second case up front for next week.', now() - interval '1 day 20 hours');

  for d in 0..13 loop
    payload := (select jsonb_build_object('gross', 640 + d * 11, 'discounts', 22, 'net', 618 + d * 11, 'tax', 51.29, 'total', 669.29 + d * 11, 'cash', 212.5, 'card', 456.79 + d * 11, 'split', 0, 'online', 0, 'count', 74));
    insert into public.daily_sales_summary (tenant_id, location_id, register_id, business_date, payload) values (t, l1, 'demo', day0 - d, jsonb_build_object('totals', payload, 'refunds', '{"count":1,"amount":4.99}'::jsonb, 'voids', '{"count":1,"amount":9.99}'::jsonb, 'no_sales', 1, 'cash_drops', '{"count":1,"amount":150}'::jsonb,
      'by_category', '[{"category":"Snacks","qty":61,"revenue":214.6},{"category":"Drinks","qty":48,"revenue":158.4},{"category":"Phone accessories","qty":19,"revenue":245}]'::jsonb,
      'by_hour', '[{"hour":9,"count":8,"revenue":61.2},{"hour":12,"count":21,"revenue":190.5},{"hour":15,"count":17,"revenue":142.1},{"hour":18,"count":28,"revenue":224.2}]'::jsonb,
      'events', jsonb_build_array(jsonb_build_object('kind', 'refund', 'at', ((day0 - d) + time '11:12') at time zone 'America/Chicago', 'by', 'Ana Flores', 'amount', 4.99, 'note', 'Opened package', 'ref', 1), jsonb_build_object('kind', 'no_sale', 'at', ((day0 - d) + time '13:40') at time zone 'America/Chicago', 'by', 'Sam Porter', 'amount', 0, 'note', 'Change for a customer', 'ref', null), jsonb_build_object('kind', 'void', 'at', ((day0 - d) + time '16:05') at time zone 'America/Chicago', 'by', 'Marcus Reed', 'amount', 9.99, 'note', 'Rang up twice', 'ref', 2)),
      'z', case when d = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('generated_at', ((day0 - d) + time '21:05') at time zone 'America/Chicago', 'opened_at', ((day0 - d) + time '08:00') at time zone 'America/Chicago', 'covers', 'register', 'printed', payload, 'on_file', payload)) end, 'generated_at', now()));
  end loop;
end $$;
