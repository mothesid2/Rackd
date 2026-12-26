-- 105: schedule and shift trades, team feed, stock alerts, notifications, tax documents, daily sales rows.
-- Same access rules as 104: no table rights for app sign-ins, everything goes through ta_* functions.
-- Additive. Reverse with supabase/down/105_down.sql.

-- ---------------------------------------------------------------- notifications
create table if not exists public.staff_devices (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null,
  employee_uid uuid not null,
  platform     text not null check (platform in ('ios', 'android', 'web')),
  token        text not null unique check (char_length(token) between 10 and 4096),   -- APNs or FCM token, or the web push endpoint
  p256dh       text,
  auth         text,
  created_at   timestamptz not null default now(),
  last_seen    timestamptz not null default now()
);
create index if not exists idx_staff_devices_emp on public.staff_devices (tenant_id, employee_uid);

create table if not exists public.staff_prefs (
  tenant_id uuid not null, employee_uid uuid not null,
  push_shifts boolean not null default true, push_feed boolean not null default true,
  alert_low boolean, alert_zero boolean,              -- null = the business default
  digest boolean not null default false, quiet_start time, quiet_end time,
  primary key (tenant_id, employee_uid)
);

create table if not exists public.staff_notifications (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null,
  employee_uid uuid not null,
  topic        text not null check (topic in ('shifts', 'stock', 'feed', 'time')),
  title        text not null,
  body         text not null,
  link         text,
  dedupe_key   text,
  created_at   timestamptz not null default now(),
  read_at      timestamptz,
  push_after   timestamptz,                           -- null = in-app only
  pushed_at    timestamptz,
  push_tries   integer not null default 0
);
create index if not exists idx_staff_notifications_inbox on public.staff_notifications (tenant_id, employee_uid, created_at desc);
create index if not exists idx_staff_notifications_push on public.staff_notifications (push_after) where pushed_at is null and push_after is not null;
create unique index if not exists uq_staff_notifications_dedupe on public.staff_notifications (tenant_id, employee_uid, dedupe_key) where dedupe_key is not null;

-- Every message goes to the in-app list; a push follows unless that person turned the topic off. Quiet hours delay the push.
create or replace function public.ta_notify(p_tenant uuid, p_employee uuid, p_topic text, p_title text, p_body text, p_link text default null, p_dedupe text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s public.staff_settings; p public.staff_prefs; v_local timestamp; v_after timestamptz := now(); q1 time; q2 time; z text;
begin
  if not exists (select 1 from public.staff_accounts a join public.employees_cloud e on e.tenant_id = a.tenant_id and e.uid = a.employee_uid
                  where a.tenant_id = p_tenant and a.employee_uid = p_employee and a.is_active and coalesce(e.is_active, true)) then return; end if;
  s := public.ta_settings(p_tenant);
  select * into p from public.staff_prefs where tenant_id = p_tenant and employee_uid = p_employee;
  if (p_topic = 'shifts' and not coalesce(p.push_shifts, true)) or (p_topic = 'feed' and not coalesce(p.push_feed, true)) then v_after := null; end if;
  if v_after is not null then
    z := public.ta_timezone(p_tenant); v_local := now() at time zone z; q1 := coalesce(p.quiet_start, s.quiet_start); q2 := coalesce(p.quiet_end, s.quiet_end);
    if q1 > q2 and (v_local::time >= q1 or v_local::time < q2) then
      v_after := ((v_local::date + case when v_local::time >= q1 then 1 else 0 end) + q2) at time zone z;
    elsif q1 < q2 and v_local::time >= q1 and v_local::time < q2 then v_after := (v_local::date + q2) at time zone z;
    end if;
  end if;
  insert into public.staff_notifications (tenant_id, employee_uid, topic, title, body, link, dedupe_key, push_after)
  values (p_tenant, p_employee, p_topic, left(p_title, 80), left(p_body, 200), p_link, p_dedupe, v_after) on conflict do nothing;
end;
$$;
create or replace function public.ta_notify_role(p_tenant uuid, p_key text, p_topic text, p_title text, p_body text, p_link text default null, p_dedupe text default null, p_except uuid default null)
returns void language sql security definer set search_path = public as $$
  select public.ta_notify(p_tenant, a.employee_uid, p_topic, p_title, p_body, p_link, p_dedupe) from public.staff_accounts a
   where a.tenant_id = p_tenant and a.is_active and a.employee_uid is distinct from p_except and public.ta_has(p_tenant, a.employee_uid, p_key);
$$;

create or replace function public.ta_inbox(p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ta_require();
  return coalesce((select jsonb_agg(to_jsonb(x)) from (select n.id, n.topic, n.title, n.body, n.link, n.created_at, n.read_at from public.staff_notifications n
     where n.tenant_id = public.ta_tenant() and n.employee_uid = public.ta_uid() order by n.created_at desc limit least(p_limit, 200)) x), '[]'::jsonb);
end;
$$;
create or replace function public.ta_inbox_read(p_id uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ta_require();
  update public.staff_notifications set read_at = now() where tenant_id = public.ta_tenant() and employee_uid = public.ta_uid() and read_at is null and (p_id is null or id = p_id);
end;
$$;
create or replace function public.ta_prefs(p_patch jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); u uuid := public.ta_uid(); p public.staff_prefs; s public.staff_settings;
begin
  perform public.ta_require();
  if u is null then raise exception 'employee_required'; end if;
  if p_patch is not null then
    insert into public.staff_prefs (tenant_id, employee_uid) values (t, u) on conflict do nothing;
    select * into p from public.staff_prefs where tenant_id = t and employee_uid = u;
    p := jsonb_populate_record(p, p_patch - 'tenant_id' - 'employee_uid');
    update public.staff_prefs set push_shifts = p.push_shifts, push_feed = p.push_feed, alert_low = p.alert_low, alert_zero = p.alert_zero, digest = p.digest, quiet_start = p.quiet_start, quiet_end = p.quiet_end
     where tenant_id = t and employee_uid = u;
  end if;
  select * into p from public.staff_prefs where tenant_id = t and employee_uid = u;
  s := public.ta_settings(t);
  return jsonb_build_object('push_shifts', coalesce(p.push_shifts, true), 'push_feed', coalesce(p.push_feed, true), 'alert_low', coalesce(p.alert_low, s.alert_low_default),
    'alert_zero', coalesce(p.alert_zero, s.alert_zero_default), 'digest', coalesce(p.digest, false), 'quiet_start', coalesce(p.quiet_start, s.quiet_start), 'quiet_end', coalesce(p.quiet_end, s.quiet_end));
end;
$$;
create or replace function public.ta_device_save(p_platform text, p_token text, p_p256dh text default null, p_auth text default null, p_old_token text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ta_require();
  if p_old_token is not null and p_old_token <> p_token then delete from public.staff_devices where token = p_old_token and employee_uid = public.ta_uid(); end if;
  insert into public.staff_devices (tenant_id, employee_uid, platform, token, p256dh, auth) values (public.ta_tenant(), public.ta_uid(), p_platform, p_token, p_p256dh, p_auth)
  on conflict (token) do update set tenant_id = excluded.tenant_id, employee_uid = excluded.employee_uid, p256dh = excluded.p256dh, auth = excluded.auth, last_seen = now();   -- a shared phone follows whoever is signed in
end;
$$;
create or replace function public.ta_device_remove(p_token text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ta_require();
  delete from public.staff_devices where token = p_token and tenant_id = public.ta_tenant() and employee_uid = public.ta_uid();
end;
$$;
-- push worker (service role)
create or replace function public.staff_push_claim(p_limit integer default 50)
returns table (id uuid, topic text, title text, body text, link text, devices jsonb) language plpgsql security definer set search_path = public as $$
begin
  return query
  with c as (select n.id from public.staff_notifications n where n.pushed_at is null and n.push_after <= now() and n.push_tries < 4 and n.created_at > now() - interval '2 days'
              order by n.push_after limit least(p_limit, 200) for update skip locked),
  u as (update public.staff_notifications n set push_tries = n.push_tries + 1, push_after = now() + interval '2 minutes' * (n.push_tries + 1) from c where n.id = c.id returning n.*)
  select u.id, u.topic, u.title, u.body, u.link, coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'platform', d.platform, 'token', d.token, 'p256dh', d.p256dh, 'auth', d.auth))
     from public.staff_devices d where d.tenant_id = u.tenant_id and d.employee_uid = u.employee_uid), '[]'::jsonb) from u;
end;
$$;
create or replace function public.staff_push_done(p_ids uuid[], p_gone uuid[] default '{}')
returns void language sql security definer set search_path = public as $$
  update public.staff_notifications set pushed_at = now() where id = any (p_ids);
  delete from public.staff_devices where id = any (p_gone);
$$;

-- ---------------------------------------------------------------- stock alerts
create table if not exists public.stock_alerts (
  tenant_id uuid not null, location_id uuid not null, barcode text not null,
  level text not null check (level in ('ok', 'low', 'zero')), changed_at timestamptz not null default now(), alerted_at timestamptz, alerted_level text,
  primary key (tenant_id, location_id, barcode)
);
-- Runs when a register's stock reaches the cloud. One alert when an item falls to its reorder point and one more at zero;
-- nothing again until it has been back above. Registers of one store can report slightly different numbers for a moment,
-- so the same alert is not repeated within an hour.
create or replace function public.ta_stock_alert()
returns trigger language plpgsql security definer set search_path = public as $$
declare v text; a public.stock_alerts; r record; s public.staff_settings;
begin
  if new.barcode is null or new.location_id is null or not coalesce(new.is_active, true) then return null; end if;
  v := case when new.quantity <= 0 then 'zero' when new.reorder_point is not null and new.quantity <= new.reorder_point then 'low' else 'ok' end;
  select * into a from public.stock_alerts where tenant_id = new.tenant_id and location_id = new.location_id and barcode = new.barcode for update;
  if a.barcode is null then       -- first sight of an item (an import, a new register): remember, do not alert
    insert into public.stock_alerts (tenant_id, location_id, barcode, level) values (new.tenant_id, new.location_id, new.barcode, v) on conflict do nothing;
    return null;
  end if;
  if a.level = v then return null; end if;
  update public.stock_alerts set level = v, changed_at = now() where tenant_id = new.tenant_id and location_id = new.location_id and barcode = new.barcode;
  if v = 'ok' or (v = 'low' and a.level = 'zero') or (a.alerted_level = v and a.alerted_at > now() - interval '1 hour') then return null; end if;
  update public.stock_alerts set alerted_at = now(), alerted_level = v where tenant_id = new.tenant_id and location_id = new.location_id and barcode = new.barcode;
  s := public.ta_settings(new.tenant_id);
  for r in select sa.employee_uid from public.staff_accounts sa left join public.staff_prefs p on p.tenant_id = sa.tenant_id and p.employee_uid = sa.employee_uid
            where sa.tenant_id = new.tenant_id and sa.is_active and public.ta_has(new.tenant_id, sa.employee_uid, 'view_inventory')
              and case v when 'low' then coalesce(p.alert_low, s.alert_low_default) else coalesce(p.alert_zero, s.alert_zero_default) end loop
    perform public.ta_notify(new.tenant_id, r.employee_uid, 'stock', case v when 'low' then 'Low stock' else 'Out of stock' end,
      case v when 'low' then 'Low stock: ' else 'Out of stock: ' end || coalesce(new.name, new.barcode), '/inventory/' || new.location_id || '/' || new.barcode);
  end loop;
  return null;
end;
$$;
drop trigger if exists trg_ta_stock_alert on public.inventory_cloud;
create trigger trg_ta_stock_alert after insert or update of quantity, reorder_point on public.inventory_cloud for each row execute function public.ta_stock_alert();

create or replace function public.ta_inventory(p_location uuid default null, p_search text default null, p_category text default null, p_level text default null, p_limit integer default 100, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); v_cost boolean;
begin
  perform public.ta_require('view_inventory');
  v_cost := public.ta_can('view_costs');
  return coalesce((select jsonb_agg(to_jsonb(x) - case when v_cost then '' else 'cost' end) from (
    select l.*, (public.product_packs_public(t, l.barcode)) as packs from (
      select distinct on (i.location_id, i.barcode) i.location_id, i.barcode, i.name, i.category, i.vendor, i.price, i.cost, i.quantity, i.reorder_point, i.updated_at,
             case when i.quantity <= 0 then 'zero' when i.reorder_point is not null and i.quantity <= i.reorder_point then 'low' else 'ok' end as level
        from public.inventory_cloud i where i.tenant_id = t and i.barcode is not null and coalesce(i.is_active, true) and (p_location is null or i.location_id = p_location)
       order by i.location_id, i.barcode, i.updated_at desc) l
     where (coalesce(trim(p_search), '') = '' or strpos(lower(l.name), lower(trim(p_search))) > 0 or l.barcode = trim(p_search)
            or exists (select 1 from public.product_packs k where k.tenant_id = t and k.is_active and k.barcode = trim(p_search) and k.product_barcode = l.barcode))
       and (p_category is null or l.category = p_category) and (p_level is null or l.level = p_level or (p_level = 'low' and l.level = 'zero'))
     order by l.name, l.barcode limit least(p_limit, 500) offset p_offset) x), '[]'::jsonb);
end;
$$;
create or replace function public.product_packs_public(p_tenant uuid, p_barcode text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('uid', k.uid, 'name', k.name, 'units_per_pack', k.units_per_pack, 'barcode', k.barcode, 'is_default_receiving', k.is_default_receiving) order by k.sort_order, k.units_per_pack), '[]'::jsonb)
    from public.product_packs k where k.tenant_id = p_tenant and k.product_barcode = p_barcode and k.is_active;
$$;
revoke all on function public.product_packs_public(uuid, text) from public, anon, authenticated;
create or replace function public.ta_categories()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ta_require('view_inventory');
  return coalesce((select jsonb_agg(c order by c) from (select distinct i.category c from public.inventory_cloud i where i.tenant_id = public.ta_tenant() and i.category is not null and coalesce(i.is_active, true)) x), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- schedule
create table if not exists public.shifts (
  uid uuid primary key default gen_random_uuid(), tenant_id uuid not null, location_id uuid not null,
  employee_uid uuid,                                  -- null = open shift
  start_at timestamptz not null, end_at timestamptz not null, role_label text, notes text, reminder_sent_at timestamptz,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  constraint shift_order check (end_at > start_at and end_at - start_at <= interval '24 hours')
);
create index if not exists idx_shifts_range on public.shifts (tenant_id, start_at) where not deleted;
create table if not exists public.shift_trades (
  uid uuid primary key default gen_random_uuid(), tenant_id uuid not null, shift_uid uuid not null references public.shifts (uid),
  requested_by uuid not null, target_uid uuid, accepted_by uuid, swap_shift_uid uuid references public.shifts (uid), note text,
  status text not null default 'requested' check (status in ('requested', 'accepted', 'approved', 'declined', 'cancelled')),
  decided_by uuid, decided_at timestamptz, created_at timestamptz not null default now()
);
create unique index if not exists uq_shift_trades_open on public.shift_trades (shift_uid) where status in ('requested', 'accepted');
create table if not exists public.shift_templates (
  uid uuid primary key default gen_random_uuid(), tenant_id uuid not null, name text not null check (char_length(trim(name)) > 0), items jsonb not null, created_at timestamptz not null default now()
);

-- the work week starts on the weekday the pay period starts on (weekly and biweekly), otherwise on Monday
create or replace function public.ta_week_start(p_tenant uuid, p_date date)
returns date language plpgsql stable security definer set search_path = public as $$
declare s public.staff_settings := public.ta_settings(p_tenant); d integer;
begin
  d := case when s.pay_period_type in ('weekly', 'biweekly') then extract(dow from s.pay_period_anchor)::integer else 1 end;
  return p_date - ((extract(dow from p_date)::integer - d + 7) % 7);
end;
$$;
-- Reasons this person should not take this shift. p_ignore: a shift they would give up in return.
create or replace function public.ta_shift_warnings(p_tenant uuid, p_employee uuid, p_shift uuid, p_ignore uuid default null)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare s public.shifts; w text[] := '{}'; z text; ws date; v_hours numeric; v_rule text;
begin
  select * into s from public.shifts where uid = p_shift and tenant_id = p_tenant;
  if exists (select 1 from public.shifts o where o.tenant_id = p_tenant and o.employee_uid = p_employee and not o.deleted and o.uid <> p_shift and o.uid is distinct from p_ignore
              and o.start_at < s.end_at and s.start_at < o.end_at) then w := w || 'overlap'::text; end if;
  select overtime_rule into v_rule from public.employee_pay where tenant_id = p_tenant and employee_uid = p_employee;
  z := public.ta_timezone(p_tenant, s.location_id); ws := public.ta_week_start(p_tenant, (s.start_at at time zone z)::date);
  select extract(epoch from sum(o.end_at - o.start_at)) / 3600 into v_hours from public.shifts o where o.tenant_id = p_tenant and not o.deleted and o.uid is distinct from p_ignore
     and (o.uid = p_shift or o.employee_uid = p_employee) and (o.start_at at time zone z)::date >= ws and (o.start_at at time zone z)::date < ws + 7;
  if coalesce(v_rule, 'weekly_over_40') = 'weekly_over_40' and v_hours > 40 then w := w || 'overtime'::text; end if;
  if v_rule = 'daily_over_8' then
    select extract(epoch from sum(o.end_at - o.start_at)) / 3600 into v_hours from public.shifts o where o.tenant_id = p_tenant and not o.deleted and o.uid is distinct from p_ignore
       and (o.uid = p_shift or o.employee_uid = p_employee) and (o.start_at at time zone z)::date = (s.start_at at time zone z)::date;
    if v_hours > 8 then w := w || 'overtime'::text; end if;
  end if;
  return w;
end;
$$;

create or replace function public.ta_schedule(p_start timestamptz, p_end timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); v_mgr boolean;
begin
  perform public.ta_require();
  v_mgr := public.ta_can('approve_shift_trades') or public.ta_can('manage_schedule');
  return jsonb_build_object(
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('uid', s.uid, 'location_id', s.location_id, 'employee_uid', s.employee_uid, 'employee_name', public.ta_employee_name(t, s.employee_uid),
        'start', s.start_at, 'end', s.end_at, 'role', s.role_label, 'notes', s.notes) order by s.start_at) from public.shifts s
       where s.tenant_id = t and not s.deleted and s.start_at < p_end and s.end_at > p_start), '[]'::jsonb),
    'trades', coalesce((select jsonb_agg(jsonb_build_object('uid', x.uid, 'shift_uid', x.shift_uid, 'status', x.status, 'note', x.note, 'requested_by', x.requested_by, 'requested_by_name', public.ta_employee_name(t, x.requested_by),
        'target_uid', x.target_uid, 'accepted_by', x.accepted_by, 'accepted_by_name', public.ta_employee_name(t, x.accepted_by), 'swap_shift_uid', x.swap_shift_uid,
        'start', s.start_at, 'end', s.end_at, 'swap_start', w.start_at, 'swap_end', w.end_at,
        'warnings', case when v_mgr and x.accepted_by is not null and x.status = 'accepted' then to_jsonb(public.ta_shift_warnings(t, x.accepted_by, x.shift_uid, x.swap_shift_uid)
              || case when x.swap_shift_uid is null then '{}'::text[] else public.ta_shift_warnings(t, x.requested_by, x.swap_shift_uid, x.shift_uid) end) else '[]'::jsonb end) order by x.created_at desc)
       from public.shift_trades x join public.shifts s on s.uid = x.shift_uid left join public.shifts w on w.uid = x.swap_shift_uid
       where x.tenant_id = t and (x.status in ('requested', 'accepted') or x.decided_at > now() - interval '7 days') and s.end_at > now() - interval '7 days'
         and (v_mgr or x.requested_by = public.ta_uid() or x.accepted_by = public.ta_uid() or x.target_uid = public.ta_uid() or (x.target_uid is null and x.status = 'requested'))), '[]'::jsonb));
end;
$$;

create or replace function public.ta_shift_save(p_uid uuid, p_location uuid, p_start timestamptz, p_end timestamptz, p_employee uuid default null, p_role text default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); o public.shifts; v uuid; z text;
begin
  perform public.ta_require('manage_schedule');
  if not exists (select 1 from public.locations l where l.id = p_location and l.tenant_id = t) then raise exception 'location_required'; end if;
  if p_end <= p_start or p_end - p_start > interval '24 hours' then raise exception 'shift_times_invalid'; end if;
  if p_employee is not null then
    if not exists (select 1 from public.employees_cloud e where e.tenant_id = t and e.uid = p_employee and coalesce(e.is_active, true)) then raise exception 'employee_not_found'; end if;
    if exists (select 1 from public.shifts x where x.tenant_id = t and x.employee_uid = p_employee and not x.deleted and x.uid is distinct from p_uid and x.start_at < p_end and p_start < x.end_at) then raise exception 'shift_conflict'; end if;
  end if;
  if p_uid is null then
    insert into public.shifts (tenant_id, location_id, employee_uid, start_at, end_at, role_label, notes, created_by)
    values (t, p_location, p_employee, p_start, p_end, left(nullif(trim(p_role), ''), 60), left(nullif(trim(p_notes), ''), 300), public.ta_uid()) returning uid into v;
  else
    select * into o from public.shifts where uid = p_uid and tenant_id = t and not deleted for update;
    if o.uid is null then raise exception 'shift_not_found'; end if;
    update public.shifts set location_id = p_location, employee_uid = p_employee, start_at = p_start, end_at = p_end, role_label = left(nullif(trim(p_role), ''), 60), notes = left(nullif(trim(p_notes), ''), 300),
           reminder_sent_at = null, updated_at = now() where uid = p_uid;
    v := p_uid;
    if o.employee_uid is distinct from p_employee or o.start_at <> p_start then update public.shift_trades set status = 'cancelled', decided_at = now() where shift_uid = p_uid and status in ('requested', 'accepted'); end if;
  end if;
  z := public.ta_timezone(t, p_location);
  if p_employee is not null and p_employee is distinct from public.ta_uid() and p_end > now() and (o.uid is null or o.employee_uid is distinct from p_employee or o.start_at <> p_start or o.end_at <> p_end) then
    perform public.ta_notify(t, p_employee, 'shifts', case when o.uid is null then 'New shift' else 'Shift changed' end, to_char(p_start at time zone z, 'Dy Mon FMDD, FMHH12:MI AM') || ' to ' || to_char(p_end at time zone z, 'FMHH12:MI AM'), '/schedule');
  end if;
  if o.employee_uid is not null and o.employee_uid is distinct from p_employee and o.end_at > now() then
    perform public.ta_notify(t, o.employee_uid, 'shifts', 'Shift removed', to_char(o.start_at at time zone z, 'Dy Mon FMDD, FMHH12:MI AM'), '/schedule');
  end if;
  return v;
end;
$$;
create or replace function public.ta_shift_delete(p_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.shifts;
begin
  perform public.ta_require('manage_schedule');
  update public.shifts set deleted = true, updated_at = now() where uid = p_uid and tenant_id = public.ta_tenant() and not deleted returning * into o;
  if o.uid is null then raise exception 'shift_not_found'; end if;
  update public.shift_trades set status = 'cancelled', decided_at = now() where shift_uid = p_uid and status in ('requested', 'accepted');
  if o.employee_uid is not null and o.end_at > now() then
    perform public.ta_notify(o.tenant_id, o.employee_uid, 'shifts', 'Shift removed', to_char(o.start_at at time zone public.ta_timezone(o.tenant_id, o.location_id), 'Dy Mon FMDD, FMHH12:MI AM'), '/schedule');
  end if;
end;
$$;

-- Give a shift away or swap it: ask, a coworker accepts, a manager approves.
create or replace function public.ta_trade_request(p_shift uuid, p_target uuid default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); u uuid := public.ta_uid(); s public.shifts; v uuid; r record; z text;
begin
  perform public.ta_require();
  select * into s from public.shifts where uid = p_shift and tenant_id = t and not deleted for update;
  if s.uid is null then raise exception 'shift_not_found'; end if;
  if s.start_at <= now() then raise exception 'shift_started'; end if;
  if s.employee_uid is not null and s.employee_uid <> u then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists (select 1 from public.shift_trades x where x.shift_uid = p_shift and x.status in ('requested', 'accepted')) then raise exception 'trade_exists'; end if;
  z := public.ta_timezone(t, s.location_id);
  if s.employee_uid is null then                       -- picking up an open shift goes straight to the manager
    insert into public.shift_trades (tenant_id, shift_uid, requested_by, accepted_by, note, status) values (t, p_shift, u, u, left(p_note, 300), 'accepted') returning uid into v;
    perform public.ta_notify_role(t, 'approve_shift_trades', 'shifts', 'Open shift request', public.ta_employee_name(t, u) || ' wants ' || to_char(s.start_at at time zone z, 'Dy Mon FMDD'), '/schedule/trades', null, u);
    return v;
  end if;
  if p_target = u or (p_target is not null and not exists (select 1 from public.employees_cloud e where e.tenant_id = t and e.uid = p_target and coalesce(e.is_active, true))) then raise exception 'employee_not_found'; end if;
  insert into public.shift_trades (tenant_id, shift_uid, requested_by, target_uid, note) values (t, p_shift, u, p_target, left(p_note, 300)) returning uid into v;
  for r in select a.employee_uid from public.staff_accounts a where a.tenant_id = t and a.is_active and a.employee_uid <> u and (p_target is null or a.employee_uid = p_target) loop
    perform public.ta_notify(t, r.employee_uid, 'shifts', 'Shift trade', public.ta_employee_name(t, u) || ' is offering ' || to_char(s.start_at at time zone z, 'Dy Mon FMDD, FMHH12:MI AM'), '/schedule/trades');
  end loop;
  return v;
end;
$$;
create or replace function public.ta_trade_accept(p_trade uuid, p_swap uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); u uuid := public.ta_uid(); x public.shift_trades;
begin
  perform public.ta_require();
  select * into x from public.shift_trades where uid = p_trade and tenant_id = t for update;
  if x.uid is null or x.requested_by = u or (x.target_uid is not null and x.target_uid <> u) then raise exception 'forbidden' using errcode = '42501'; end if;
  if x.status <> 'requested' then raise exception 'trade_closed'; end if;
  if p_swap is not null and not exists (select 1 from public.shifts s where s.uid = p_swap and s.tenant_id = t and s.employee_uid = u and not s.deleted and s.start_at > now()) then raise exception 'shift_not_found'; end if;
  update public.shift_trades set status = 'accepted', accepted_by = u, swap_shift_uid = p_swap where uid = p_trade;
  perform public.ta_notify(t, x.requested_by, 'shifts', 'Trade accepted', public.ta_employee_name(t, u) || ' accepted. A manager still has to approve it.', '/schedule/trades');
  perform public.ta_notify_role(t, 'approve_shift_trades', 'shifts', 'Trade needs approval', public.ta_employee_name(t, x.requested_by) || ' and ' || public.ta_employee_name(t, u), '/schedule/trades', null, u);
end;
$$;
create or replace function public.ta_trade_cancel(p_trade uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x public.shift_trades;
begin
  perform public.ta_require();
  update public.shift_trades set status = 'cancelled', decided_at = now() where uid = p_trade and tenant_id = public.ta_tenant() and public.ta_uid() in (requested_by, accepted_by) and status in ('requested', 'accepted') returning * into x;
  if x.uid is null then raise exception 'trade_closed'; end if;
  if x.accepted_by is not null and x.accepted_by <> x.requested_by then
    perform public.ta_notify(x.tenant_id, case when public.ta_uid() = x.requested_by then x.accepted_by else x.requested_by end, 'shifts', 'Trade cancelled', public.ta_employee_name(x.tenant_id, public.ta_uid()) || ' cancelled the trade', '/schedule/trades');
  end if;
end;
$$;
-- An approval that would double-book someone or put them into overtime is refused and the reasons are returned.
create or replace function public.ta_trade_decide(p_trade uuid, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); x public.shift_trades; s public.shifts; w text[]; r uuid;
begin
  perform public.ta_require('approve_shift_trades');
  select * into x from public.shift_trades where uid = p_trade and tenant_id = t for update;
  if x.uid is null or x.status <> 'accepted' then raise exception 'trade_closed'; end if;
  if public.ta_role() <> 'owner' and public.ta_uid() in (x.requested_by, x.accepted_by) then raise exception 'cannot_approve_own_trade' using errcode = '42501'; end if;
  if p_approve then
    select * into s from public.shifts where uid = x.shift_uid for update;
    if s.deleted or s.start_at <= now() then raise exception 'shift_started'; end if;
    w := public.ta_shift_warnings(t, x.accepted_by, x.shift_uid, x.swap_shift_uid);
    if x.swap_shift_uid is not null then w := w || public.ta_shift_warnings(t, x.requested_by, x.swap_shift_uid, x.shift_uid); end if;
    if cardinality(w) > 0 then return jsonb_build_object('ok', false, 'warnings', to_jsonb(w)); end if;
    update public.shifts set employee_uid = x.accepted_by, reminder_sent_at = null, updated_at = now() where uid = x.shift_uid;
    if x.swap_shift_uid is not null then update public.shifts set employee_uid = x.requested_by, reminder_sent_at = null, updated_at = now() where uid = x.swap_shift_uid; end if;
  end if;
  update public.shift_trades set status = case when p_approve then 'approved' else 'declined' end, decided_by = public.ta_uid(), decided_at = now() where uid = p_trade;
  foreach r in array array(select distinct unnest(array[x.requested_by, x.accepted_by])) loop
    perform public.ta_notify(t, r, 'shifts', case when p_approve then 'Trade approved' else 'Trade declined' end, case when p_approve then 'Your schedule has been updated' else 'The schedule stays as it was' end, '/schedule');
  end loop;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.ta_templates()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ta_require('manage_schedule');
  return coalesce((select jsonb_agg(jsonb_build_object('uid', x.uid, 'name', x.name, 'shifts', jsonb_array_length(x.items)) order by x.name) from public.shift_templates x where x.tenant_id = public.ta_tenant()), '[]'::jsonb);
end;
$$;
create or replace function public.ta_template_save(p_name text, p_week date)
returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); v uuid; j jsonb;
begin
  perform public.ta_require('manage_schedule');
  select jsonb_agg(jsonb_build_object('day', (s.start_at at time zone z)::date - p_week, 'start', (s.start_at at time zone z)::time, 'minutes', extract(epoch from s.end_at - s.start_at) / 60, 'role', s.role_label,
         'location_id', s.location_id, 'employee_uid', s.employee_uid)) into j
    from public.shifts s cross join lateral (select public.ta_timezone(t, s.location_id) z) q
   where s.tenant_id = t and not s.deleted and (s.start_at at time zone z)::date >= p_week and (s.start_at at time zone z)::date < p_week + 7;
  if j is null then raise exception 'week_is_empty'; end if;
  insert into public.shift_templates (tenant_id, name, items) values (t, left(trim(p_name), 60), j) returning uid into v;
  return v;
end;
$$;
create or replace function public.ta_template_apply(p_uid uuid, p_week date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); x jsonb; v_start timestamptz; v_end timestamptz; v_emp uuid; n integer := 0; k integer := 0;
begin
  perform public.ta_require('manage_schedule');
  for x in select jsonb_array_elements(items) from public.shift_templates where uid = p_uid and tenant_id = t loop
    v_start := ((p_week + (x ->> 'day')::integer) + (x ->> 'start')::time) at time zone public.ta_timezone(t, (x ->> 'location_id')::uuid);
    v_end := v_start + make_interval(mins => (x ->> 'minutes')::numeric::integer);
    v_emp := (x ->> 'employee_uid')::uuid;
    if v_emp is not null and not exists (select 1 from public.employees_cloud e where e.tenant_id = t and e.uid = v_emp and coalesce(e.is_active, true)) then v_emp := null; end if;   -- left the team: becomes an open shift
    begin perform public.ta_shift_save(null, (x ->> 'location_id')::uuid, v_start, v_end, v_emp, x ->> 'role'); n := n + 1;
    exception when raise_exception then k := k + 1; end;
  end loop;
  return jsonb_build_object('added', n, 'skipped', k);
end;
$$;
create or replace function public.ta_template_delete(p_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin perform public.ta_require('manage_schedule'); delete from public.shift_templates where uid = p_uid and tenant_id = public.ta_tenant(); end;
$$;

-- ---------------------------------------------------------------- team feed
create table if not exists public.feed_channels (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, kind text not null check (kind in ('announcements', 'general', 'managers', 'custom', 'dm')),
  name text not null, members uuid[], is_active boolean not null default true, created_at timestamptz not null default now());
create unique index if not exists uq_feed_channels_kind on public.feed_channels (tenant_id, kind) where kind in ('announcements', 'general', 'managers');
create unique index if not exists uq_feed_channels_dm on public.feed_channels (tenant_id, members) where kind = 'dm';
create table if not exists public.feed_posts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, channel_id uuid not null references public.feed_channels (id), parent_id uuid references public.feed_posts (id),
  author_uid uuid, author_name text not null, body text not null check (char_length(body) <= 4000), photo_path text, is_pinned boolean not null default false, needs_ack boolean not null default false,
  created_at timestamptz not null default now(), hidden_at timestamptz, hidden_by uuid, deleted_at timestamptz,
  constraint feed_post_content check (char_length(trim(body)) > 0 or photo_path is not null));
create index if not exists idx_feed_posts_channel on public.feed_posts (channel_id, created_at desc);
create index if not exists idx_feed_posts_parent on public.feed_posts (parent_id);
create table if not exists public.feed_acks (post_id uuid not null references public.feed_posts (id), tenant_id uuid not null, employee_uid uuid not null, at timestamptz not null default now(), primary key (post_id, employee_uid));
create table if not exists public.feed_mutes (channel_id uuid not null references public.feed_channels (id), tenant_id uuid not null, employee_uid uuid not null, primary key (channel_id, employee_uid));
create table if not exists public.feed_blocks (tenant_id uuid not null, blocker uuid not null, blocked uuid not null, created_at timestamptz not null default now(), primary key (tenant_id, blocker, blocked));
create table if not exists public.feed_reports (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, post_id uuid not null references public.feed_posts (id), reporter uuid not null, reason text not null,
  created_at timestamptz not null default now(), resolved_at timestamptz, resolved_by uuid, unique (post_id, reporter));
create table if not exists public.feed_audit (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, post_id uuid not null, action text not null, actor uuid, actor_name text, body text, at timestamptz not null default now());
drop trigger if exists trg_feed_audit_immutable on public.feed_audit;
create trigger trg_feed_audit_immutable before update or delete on public.feed_audit for each row execute function public.sf_block_mutation();

create or replace function public.ta_channel_ok(p_channel uuid)
returns public.feed_channels language plpgsql stable security definer set search_path = public as $$
declare c public.feed_channels;
begin
  perform public.ta_require();
  select * into c from public.feed_channels where id = p_channel and tenant_id = public.ta_tenant() and is_active;
  if c.id is null or (c.kind = 'managers' and public.ta_role() = 'employee')
     or (c.kind = 'dm' and (not (public.ta_settings(c.tenant_id)).dms_enabled or public.ta_uid() is null or not (public.ta_uid() = any (c.members)))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return c;
end;
$$;
create or replace function public.ta_feed_channels()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); u uuid := public.ta_uid(); v_dm boolean;
begin
  perform public.ta_require();
  insert into public.feed_channels (tenant_id, kind, name) values (t, 'announcements', 'Announcements'), (t, 'general', 'General'), (t, 'managers', 'Managers only') on conflict do nothing;
  v_dm := (public.ta_settings(t)).dms_enabled;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind,
       'name', case when c.kind = 'dm' then coalesce((select public.ta_employee_name(t, m) from unnest(c.members) m where m <> u limit 1), 'Direct message') else c.name end,
       'muted', exists (select 1 from public.feed_mutes m where m.channel_id = c.id and m.employee_uid = u),
       'can_post', c.kind = 'dm' or public.ta_can('post_to_feed'), 'last_at', (select max(p.created_at) from public.feed_posts p where p.channel_id = c.id and p.deleted_at is null and p.hidden_at is null))
       order by array_position(array['announcements', 'general', 'managers', 'custom', 'dm'], c.kind), c.name)
    from public.feed_channels c where c.tenant_id = t and c.is_active and (c.kind <> 'managers' or public.ta_role() <> 'employee') and (c.kind <> 'dm' or (v_dm and u = any (c.members)))), '[]'::jsonb);
end;
$$;
create or replace function public.ta_channel_save(p_id uuid, p_name text, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  perform public.ta_require(null, 'owner');
  if char_length(trim(coalesce(p_name, ''))) = 0 then raise exception 'name_required'; end if;
  if p_id is null then insert into public.feed_channels (tenant_id, kind, name) values (public.ta_tenant(), 'custom', left(trim(p_name), 40)) returning id into v;
  else update public.feed_channels set name = left(trim(p_name), 40), is_active = case when kind = 'custom' then p_active else true end where id = p_id and tenant_id = public.ta_tenant() and kind <> 'dm' returning id into v; end if;
  return v;
end;
$$;
create or replace function public.ta_dm_open(p_other uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); u uuid := public.ta_uid(); v uuid; m uuid[];
begin
  perform public.ta_require();
  if not (public.ta_settings(t)).dms_enabled then raise exception 'dms_off'; end if;
  if u is null or p_other = u or not exists (select 1 from public.employees_cloud e where e.tenant_id = t and e.uid = p_other and coalesce(e.is_active, true)) then raise exception 'employee_not_found'; end if;
  if exists (select 1 from public.feed_blocks b where b.tenant_id = t and (b.blocker, b.blocked) in ((u, p_other), (p_other, u))) then raise exception 'blocked'; end if;
  m := array[least(u, p_other), greatest(u, p_other)];
  insert into public.feed_channels (tenant_id, kind, name, members) values (t, 'dm', 'Direct message', m) on conflict do nothing;
  select id into v from public.feed_channels where tenant_id = t and kind = 'dm' and members = m;
  return v;
end;
$$;
create or replace function public.ta_feed(p_channel uuid, p_before timestamptz default null, p_parent uuid default null, p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.feed_channels; u uuid := public.ta_uid(); v_mod boolean := public.ta_role() in ('owner', 'manager');
begin
  c := public.ta_channel_ok(p_channel);
  return coalesce((select jsonb_agg(to_jsonb(x)) from (
    select p.id, p.author_uid, p.author_name, case when p.hidden_at is null or v_mod then p.body else '' end as body, p.photo_path is not null and p.hidden_at is null as has_photo, p.is_pinned, p.needs_ack, p.created_at, p.hidden_at is not null as hidden, p.author_uid = u as mine,
           exists (select 1 from public.feed_acks a where a.post_id = p.id and a.employee_uid = u) as acked, (select count(*) from public.feed_acks a where a.post_id = p.id) as acks,
           (select count(*) from public.feed_posts r where r.parent_id = p.id and r.deleted_at is null and r.hidden_at is null) as replies
      from public.feed_posts p
     where p.channel_id = c.id and p.deleted_at is null and (p.hidden_at is null or v_mod) and p.parent_id is not distinct from p_parent and (p_before is null or p.created_at < p_before)
       and (c.kind = 'announcements' or not exists (select 1 from public.feed_blocks b where b.tenant_id = c.tenant_id and b.blocker = u and b.blocked = p.author_uid))
     order by case when p_parent is null and p_before is null then p.is_pinned end desc nulls last, case when p_parent is null then p.created_at end desc, p.created_at limit least(p_limit, 100)) x), '[]'::jsonb);
end;
$$;
create or replace function public.ta_feed_post(p_channel uuid, p_body text, p_parent uuid default null, p_photo text default null, p_pin boolean default false, p_ack boolean default false, p_id uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare c public.feed_channels; t uuid := public.ta_tenant(); u uuid := public.ta_uid(); v uuid := coalesce(p_id, gen_random_uuid()); r record; v_name text; par public.feed_posts;
begin
  c := public.ta_channel_ok(p_channel);
  if exists (select 1 from public.feed_posts where id = v) then return v; end if;            -- a retried send
  if p_parent is not null then
    select * into par from public.feed_posts where id = p_parent and channel_id = c.id and parent_id is null and deleted_at is null and hidden_at is null;
    if par.id is null then raise exception 'post_not_found'; end if;
  elsif c.kind <> 'dm' then perform public.ta_require('post_to_feed'); end if;
  if p_photo is not null and p_photo not like t::text || '/%' then raise exception 'photo_invalid'; end if;
  if c.kind = 'dm' and exists (select 1 from public.feed_blocks b where b.tenant_id = t and b.blocked = u and b.blocker = any (c.members)) then raise exception 'blocked'; end if;
  if (select count(*) from public.feed_posts x where x.tenant_id = t and x.author_uid = u and x.created_at > now() - interval '1 minute') >= 20 then raise exception 'too_fast'; end if;
  v_name := coalesce(public.ta_employee_name(t, u), 'Owner');
  insert into public.feed_posts (id, tenant_id, channel_id, parent_id, author_uid, author_name, body, photo_path, is_pinned, needs_ack)
  values (v, t, c.id, p_parent, u, v_name, coalesce(trim(p_body), ''), p_photo, p_pin and p_parent is null and c.kind <> 'dm', p_ack and p_parent is null and c.kind <> 'dm');
  for r in select a.employee_uid from public.staff_accounts a where a.tenant_id = t and a.is_active and a.employee_uid is distinct from u
              and case when p_parent is not null then a.employee_uid = par.author_uid when c.kind = 'dm' then a.employee_uid = any (c.members)
                       when c.kind = 'managers' then exists (select 1 from public.employees_cloud e where e.tenant_id = t and e.uid = a.employee_uid and e.role in ('admin', 'manager')) else true end
              and not exists (select 1 from public.feed_mutes m where m.channel_id = c.id and m.employee_uid = a.employee_uid)
              and not exists (select 1 from public.feed_blocks b where b.tenant_id = t and b.blocker = a.employee_uid and b.blocked = u and c.kind <> 'announcements') loop
    perform public.ta_notify(t, r.employee_uid, 'feed', case when p_parent is not null then 'New reply' when c.kind = 'dm' then 'New message' else c.name end, v_name || case when c.kind = 'dm' then ' sent you a message' else ' posted' end, '/feed/' || c.id);
  end loop;
  return v;
end;
$$;
create or replace function public.ta_feed_action(p_post uuid, p_action text, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare p public.feed_posts; u uuid := public.ta_uid(); v_mod boolean := public.ta_role() in ('owner', 'manager');
begin
  select * into p from public.feed_posts where id = p_post and tenant_id = public.ta_tenant() and deleted_at is null;
  if p.id is null then raise exception 'post_not_found'; end if;
  perform public.ta_channel_ok(p.channel_id);
  if p_action = 'ack' then insert into public.feed_acks (post_id, tenant_id, employee_uid) values (p.id, p.tenant_id, u) on conflict do nothing; return; end if;
  if p_action = 'report' then
    insert into public.feed_reports (tenant_id, post_id, reporter, reason) values (p.tenant_id, p.id, u, left(coalesce(nullif(trim(p_reason), ''), 'Not appropriate'), 300)) on conflict do nothing;
    perform public.ta_notify(p.tenant_id, e.uid, 'feed', 'Post reported', 'A post needs your review', '/feed/reports', 'report-' || p.id) from public.employees_cloud e where e.tenant_id = p.tenant_id and e.role in ('admin', 'manager');
    return;
  end if;
  if p_action = 'delete' and p.author_uid = u then null;
  elsif p_action in ('hide', 'unhide', 'delete') and v_mod then null;
  elsif p_action in ('pin', 'unpin') and public.ta_can('post_to_feed') then null;
  else raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.feed_audit (tenant_id, post_id, action, actor, actor_name, body) values (p.tenant_id, p.id, p_action, u, coalesce(public.ta_employee_name(p.tenant_id, u), 'Owner'), p.body);
  update public.feed_posts set hidden_at = case p_action when 'hide' then now() when 'unhide' then null else hidden_at end, hidden_by = case p_action when 'hide' then u else hidden_by end,
         deleted_at = case when p_action = 'delete' then now() else deleted_at end, is_pinned = case p_action when 'pin' then true when 'unpin' then false else is_pinned end where id = p.id;
  if p_action in ('hide', 'delete') then update public.feed_reports set resolved_at = now(), resolved_by = u where post_id = p.id and resolved_at is null; end if;
end;
$$;
create or replace function public.ta_feed_mute(p_channel uuid, p_muted boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ta_channel_ok(p_channel);
  if p_muted then insert into public.feed_mutes (channel_id, tenant_id, employee_uid) values (p_channel, public.ta_tenant(), public.ta_uid()) on conflict do nothing;
  else delete from public.feed_mutes where channel_id = p_channel and employee_uid = public.ta_uid(); end if;
end;
$$;
create or replace function public.ta_block(p_employee uuid default null, p_blocked boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.ta_require();
  if p_employee is not null and p_employee is distinct from public.ta_uid() then
    if p_blocked then insert into public.feed_blocks (tenant_id, blocker, blocked) values (public.ta_tenant(), public.ta_uid(), p_employee) on conflict do nothing;
    else delete from public.feed_blocks where tenant_id = public.ta_tenant() and blocker = public.ta_uid() and blocked = p_employee; end if;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('uid', b.blocked, 'name', public.ta_employee_name(b.tenant_id, b.blocked))) from public.feed_blocks b where b.tenant_id = public.ta_tenant() and b.blocker = public.ta_uid()), '[]'::jsonb);
end;
$$;
create or replace function public.ta_feed_reports(p_resolve uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant();
begin
  perform public.ta_require();
  if public.ta_role() = 'employee' then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_resolve is not null then update public.feed_reports set resolved_at = now(), resolved_by = public.ta_uid() where post_id = p_resolve and tenant_id = t and resolved_at is null; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('post_id', p.id, 'channel_id', p.channel_id, 'author_name', p.author_name, 'body', p.body, 'hidden', p.hidden_at is not null, 'reasons', x.reasons, 'at', x.at) order by x.at desc)
    from (select r.post_id, jsonb_agg(r.reason) reasons, max(r.created_at) at from public.feed_reports r where r.tenant_id = t and r.resolved_at is null group by r.post_id) x join public.feed_posts p on p.id = x.post_id
    join public.feed_channels c on c.id = p.channel_id where p.deleted_at is null and (c.kind <> 'dm' or public.ta_role() = 'owner')), '[]'::jsonb);
end;
$$;
-- storage paths of photos the caller may see; the staff-app function turns them into short-lived links
create or replace function public.ta_photo_paths(p_posts uuid[])
returns table (id uuid, path text) language plpgsql stable security definer set search_path = public as $$
declare r record;
begin
  perform public.ta_require();
  for r in select p.id, p.photo_path, p.channel_id from public.feed_posts p where p.id = any (p_posts[1:50]) and p.tenant_id = public.ta_tenant() and p.photo_path is not null and p.deleted_at is null and p.hidden_at is null loop
    begin perform public.ta_channel_ok(r.channel_id); exception when insufficient_privilege then continue; end;
    id := r.id; path := r.photo_path; return next;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- tax documents
create table if not exists public.tax_documents (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, employee_uid uuid not null, year integer not null check (year between 2000 and 2100), type text not null check (type in ('w2', '1099')),
  storage_path text not null unique, uploaded_by uuid, uploaded_at timestamptz not null default now(), deleted_at timestamptz);
create index if not exists idx_tax_documents_emp on public.tax_documents (tenant_id, employee_uid);
create table if not exists public.tax_document_access (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, document_id uuid not null, actor uuid, actor_name text, action text not null check (action in ('upload', 'open', 'remove')), at timestamptz not null default now());
drop trigger if exists trg_tax_access_immutable on public.tax_document_access;
create trigger trg_tax_access_immutable before update or delete on public.tax_document_access for each row execute function public.sf_block_mutation();

create or replace function public.ta_docs(p_employee uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v uuid := coalesce(p_employee, public.ta_uid());
begin
  perform public.ta_require();
  if v is distinct from public.ta_uid() then perform public.ta_require('view_tax_documents'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'year', d.year, 'type', d.type, 'uploaded_at', d.uploaded_at) order by d.year desc, d.uploaded_at desc)
    from public.tax_documents d where d.tenant_id = public.ta_tenant() and d.employee_uid = v and d.deleted_at is null), '[]'::jsonb);
end;
$$;
create or replace function public.ta_doc_add(p_employee uuid, p_year integer, p_type text, p_path text)
returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); v uuid;
begin
  perform public.ta_require(null, 'owner');
  if not exists (select 1 from public.employees_cloud e where e.tenant_id = t and e.uid = p_employee) then raise exception 'employee_not_found'; end if;
  if p_path not like t::text || '/' || p_employee::text || '/%.pdf' then raise exception 'path_invalid'; end if;
  insert into public.tax_documents (tenant_id, employee_uid, year, type, storage_path, uploaded_by) values (t, p_employee, p_year, p_type, p_path, public.ta_uid()) returning id into v;
  insert into public.tax_document_access (tenant_id, document_id, actor, actor_name, action) values (t, v, public.ta_uid(), coalesce(public.ta_employee_name(t, public.ta_uid()), 'Owner'), 'upload');
  perform public.ta_notify(t, p_employee, 'time', 'New document', 'A tax document was added for you', '/documents');
  return v;
end;
$$;
create or replace function public.ta_doc_remove(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ta_require(null, 'owner');
  update public.tax_documents set deleted_at = now() where id = p_id and tenant_id = public.ta_tenant() and deleted_at is null;
  if found then insert into public.tax_document_access (tenant_id, document_id, actor, actor_name, action) values (public.ta_tenant(), p_id, public.ta_uid(), coalesce(public.ta_employee_name(public.ta_tenant(), public.ta_uid()), 'Owner'), 'remove'); end if;
end;
$$;
-- Opening needs a sign-in confirmed in the last 10 minutes (password or biometrics) and always leaves a log row.
create or replace function public.ta_doc_open(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare d public.tax_documents;
begin
  perform public.ta_require();
  select * into d from public.tax_documents where id = p_id and tenant_id = public.ta_tenant() and deleted_at is null;
  if d.id is null or (d.employee_uid is distinct from public.ta_uid() and not public.ta_can('view_tax_documents')) then raise exception 'forbidden' using errcode = '42501'; end if;
  if auth.jwt() ->> 'kind' <> 'staff' or to_timestamp(coalesce((auth.jwt() ->> 'confirmed_at')::bigint, 0)) < now() - interval '10 minutes' then raise exception 'confirm_sign_in'; end if;
  insert into public.tax_document_access (tenant_id, document_id, actor, actor_name, action) values (d.tenant_id, d.id, public.ta_uid(), public.ta_employee_name(d.tenant_id, public.ta_uid()), 'open');
  return d.storage_path;
end;
$$;
create or replace function public.ta_doc_log()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ta_require(null, 'owner');
  return coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'by', a.actor_name, 'employee_name', public.ta_employee_name(d.tenant_id, d.employee_uid), 'year', d.year, 'type', d.type) order by a.at desc)
    from (select * from public.tax_document_access x where x.tenant_id = public.ta_tenant() order by x.at desc limit 300) a join public.tax_documents d on d.id = a.document_id), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- daily sales rows, published by each register
create table if not exists public.daily_sales_summary (
  tenant_id uuid not null, location_id uuid not null, register_id text not null, business_date date not null, payload jsonb not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), primary key (tenant_id, location_id, register_id, business_date));
create or replace function public.ta_sales(p_from date, p_to date, p_location uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ta_require('view_sales_audit');
  if p_to - p_from > 62 then raise exception 'range_too_long'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('location_id', d.location_id, 'register_id', d.register_id, 'date', d.business_date, 'synced_at', d.updated_at, 'payload', d.payload) order by d.business_date, d.register_id)
    from public.daily_sales_summary d where d.tenant_id = public.ta_tenant() and d.business_date between p_from and p_to and (p_location is null or d.location_id = p_location)), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- scheduled jobs (service role) and account removal
create or replace function public.ta_housekeeping()
returns void language plpgsql security definer set search_path = public as $$
declare r record; h integer;
begin
  for r in select c.* from public.time_clock_cloud c where c.clock_out is null and not c.deleted and c.clock_in > now() - interval '7 days' and c.clock_in < now() - interval '1 hour' loop
    h := (public.ta_settings(r.tenant_id)).forgotten_after_hours;
    if now() - r.clock_in > make_interval(hours => h) then
      perform public.ta_notify(r.tenant_id, r.employee_uid, 'time', 'Still clocked in?', 'You have been clocked in for over ' || h || ' hours', '/time', 'open-' || r.uid);
      perform public.ta_notify_role(r.tenant_id, 'edit_time_entries', 'time', 'Clock-out missing', coalesce(public.ta_employee_name(r.tenant_id, r.employee_uid), 'Someone') || ' has been clocked in for over ' || h || ' hours', '/hours', 'open-' || r.uid, r.employee_uid);
    end if;
  end loop;
end;
$$;
create or replace function public.ta_digest_run()
returns void language plpgsql security definer set search_path = public as $$
declare r record; n_low integer; n_zero integer; z text;
begin
  for r in select p.* from public.staff_prefs p join public.staff_accounts a on a.tenant_id = p.tenant_id and a.employee_uid = p.employee_uid and a.is_active where p.digest and public.ta_has(p.tenant_id, p.employee_uid, 'view_inventory') loop
    z := public.ta_timezone(r.tenant_id);
    continue when extract(hour from now() at time zone z) <> (public.ta_settings(r.tenant_id)).digest_hour;
    select count(*) filter (where level = 'low'), count(*) filter (where level = 'zero') into n_low, n_zero from public.stock_alerts where tenant_id = r.tenant_id;
    if n_low + n_zero > 0 then perform public.ta_notify(r.tenant_id, r.employee_uid, 'stock', 'Daily stock summary', n_zero || ' out of stock, ' || n_low || ' low', '/inventory?level=low', 'digest-' || (now() at time zone z)::date); end if;
  end loop;
end;
$$;
-- "Delete account" in the app: the sign-in, email, devices, preferences and messages go. Time and pay records belong to the
-- business and stay for its retention period; the person's name stays on those records only.
create or replace function public.ta_account_delete()
returns void language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); u uuid := public.ta_uid();
begin
  perform public.ta_require();
  if auth.jwt() ->> 'kind' <> 'staff' then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.staff_devices where tenant_id = t and employee_uid = u;
  delete from public.staff_prefs where tenant_id = t and employee_uid = u;
  delete from public.staff_notifications where tenant_id = t and employee_uid = u;
  delete from public.feed_mutes where tenant_id = t and employee_uid = u;
  delete from public.feed_blocks where tenant_id = t and u in (blocker, blocked);
  update public.feed_posts set author_name = 'Former team member', author_uid = null, photo_path = null, body = '(removed)', deleted_at = coalesce(deleted_at, now()) where tenant_id = t and author_uid = u;
  delete from public.staff_invites where tenant_id = t and employee_uid = u;
  delete from public.staff_tokens where tenant_id = t and employee_uid = u;
  delete from public.staff_accounts where tenant_id = t and employee_uid = u;
end;
$$;
-- People who left and whose last time record is older than the retention setting. A list for the owner; nothing is deleted automatically.
create or replace function public.ta_retention_due()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); y integer;
begin
  perform public.ta_require(null, 'owner');
  y := (public.ta_settings(t)).retention_years;
  return coalesce((select jsonb_agg(jsonb_build_object('uid', e.uid, 'name', coalesce(e.name, e.username), 'last_record', x.last)) from public.employees_cloud e
    join lateral (select max(c.clock_in) as last from public.time_clock_cloud c where c.tenant_id = t and c.employee_uid = e.uid) x on true
   where e.tenant_id = t and not coalesce(e.is_active, true) and x.last < now() - make_interval(years => y)), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- row access, storage, function rights
do $$
declare x text;
begin
  foreach x in array array['staff_devices', 'staff_prefs', 'staff_notifications', 'stock_alerts', 'shifts', 'shift_trades', 'shift_templates', 'feed_channels', 'feed_posts', 'feed_acks', 'feed_mutes', 'feed_blocks', 'feed_reports', 'feed_audit',
                           'tax_documents', 'tax_document_access', 'daily_sales_summary'] loop
    execute format('alter table public.%I enable row level security', x);
    execute format('revoke all on public.%I from anon, authenticated', x);
    execute format('grant all on public.%I to service_role', x);
  end loop;
end $$;
grant select, insert, update on public.daily_sales_summary to authenticated;
drop policy if exists daily_sales_own on public.daily_sales_summary;
create policy daily_sales_own on public.daily_sales_summary for all to authenticated
  using (tenant_id = public.current_tenant_id() and location_id = public.current_location_id()) with check (tenant_id = public.current_tenant_id() and location_id = public.current_location_id());
drop trigger if exists trg_daily_sales_updated_at on public.daily_sales_summary;
create trigger trg_daily_sales_updated_at before update on public.daily_sales_summary for each row execute function public.set_updated_at();

-- private buckets: no policies on storage.objects, so only the server (service role) can read or write them
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('tax-documents', 'tax-documents', false, 10485760, array['application/pdf']), ('team-photos', 'team-photos', false, 8388608, array['image/jpeg', 'image/png', 'image/webp']) on conflict (id) do nothing;
select public.ta_lock_functions();
