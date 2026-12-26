-- 104: team identity, permissions, time clock and pay for the Rackd Staff app, the POS and the portals.
--
-- How access works
--   * Staff app tokens carry kind='staff' and staff_tenant_id, and deliberately NO tenant_id claim. Every existing policy
--     and function keys on current_tenant_id(), so a staff token can read nothing directly; it can only call ta_* functions.
--   * Every ta_* function resolves the caller itself (business, employee, role) and checks a named permission.
--   * Pay, invites and sign-in tables have no table grants at all.
-- Additive. Reverse with supabase/down/104_down.sql. Times are stored in UTC and shown in the location's time zone.

-- ---------------------------------------------------------------- tables
create table if not exists public.staff_accounts (
  tenant_id       uuid not null,
  employee_uid    uuid not null,
  email           text not null check (email = lower(email) and email like '%_@_%'),
  password_hash   text,
  session_version integer not null default 1,        -- raised to sign every device out
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  last_login_at   timestamptz,
  primary key (tenant_id, employee_uid)
);
create unique index if not exists uq_staff_accounts_email on public.staff_accounts (email);

create table if not exists public.staff_invites (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null,
  employee_uid uuid not null,
  email        text not null,
  code_hash    text not null unique,
  expires_at   timestamptz not null,
  used_at      timestamptz,
  created_by   uuid,
  created_at   timestamptz not null default now()
);
create index if not exists idx_staff_invites_emp on public.staff_invites (tenant_id, employee_uid);

-- refresh tokens and one-time email links; only hashes are stored
create table if not exists public.staff_tokens (
  token_hash   text primary key,
  kind         text not null check (kind in ('refresh', 'magic')),
  tenant_id    uuid not null,
  employee_uid uuid not null,
  device_id    text,
  expires_at   timestamptz not null,
  used_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists idx_staff_tokens_emp on public.staff_tokens (tenant_id, employee_uid);

create table if not exists public.employee_pay (
  tenant_id         uuid not null,
  employee_uid      uuid not null,
  hourly_rate_cents integer check (hourly_rate_cents is null or hourly_rate_cents between 0 and 100000),
  worker_type       text not null default 'w2' check (worker_type in ('w2', '1099')),
  overtime_rule     text not null default 'weekly_over_40' check (overtime_rule in ('none', 'weekly_over_40', 'daily_over_8')),
  show_pay          boolean not null default true,
  deductions        jsonb not null default '[]'::jsonb,   -- [{name, kind: flat|percent, amount}] entered by the owner, estimates only
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  primary key (tenant_id, employee_uid)
);

create table if not exists public.staff_settings (
  tenant_id             uuid primary key,
  pay_period_type       text not null default 'biweekly' check (pay_period_type in ('weekly', 'biweekly', 'semimonthly', 'monthly')),
  pay_period_anchor     date not null default date '2026-01-05',
  show_estimated_pay    boolean not null default true,
  forgotten_after_hours integer not null default 14 check (forgotten_after_hours between 1 and 48),
  clock_skew_minutes    integer not null default 5 check (clock_skew_minutes between 1 and 120),
  require_pin_at_pos    boolean not null default true,
  location_check        boolean not null default false,
  dms_enabled           boolean not null default false,
  doc_sharing           boolean not null default false,
  alert_low_default     boolean not null default true,
  alert_zero_default    boolean not null default true,
  digest_hour           integer not null default 8 check (digest_hour between 0 and 23),
  quiet_start           time not null default '21:00',
  quiet_end             time not null default '07:00',
  retention_years       integer not null default 4 check (retention_years between 3 and 10),
  updated_at            timestamptz not null default now(),
  cloud_id              bigint generated always as identity
);

create table if not exists public.role_permissions (
  uid            uuid not null default gen_random_uuid(),
  tenant_id      uuid not null,
  role           text not null check (role in ('manager', 'employee')),
  permission_key text not null,
  is_granted     boolean not null,
  updated_at     timestamptz not null default now(),
  cloud_id       bigint generated always as identity,
  primary key (tenant_id, role, permission_key)
);

-- "back to the role's answer" has to reach the registers too, so the row is marked instead of deleted
alter table public.employee_permissions_cloud add column if not exists cleared boolean not null default false;

-- time entries stay in time_clock_cloud, the table the registers already sync
alter table public.time_clock_cloud add column if not exists source text check (source is null or source in ('staff_app', 'pos', 'manager_edit'));
alter table public.time_clock_cloud add column if not exists device_id text;
alter table public.time_clock_cloud add column if not exists notes text;
alter table public.time_clock_cloud add column if not exists flags text[] not null default '{}';
alter table public.time_clock_cloud add column if not exists edited_at timestamptz;
create index if not exists idx_time_clock_cloud_emp on public.time_clock_cloud (tenant_id, employee_uid, clock_in);

create or replace view public.time_entries with (security_invoker = true) as
  select uid as id, tenant_id as business_id, employee_uid as employee_id, clock_in as clock_in_at, clock_out as clock_out_at,
         coalesce(source, case when register_id = 'manager' then 'manager_edit' else 'pos' end) as source, device_id, location_id, notes, flags, edited_at
    from public.time_clock_cloud where not deleted;

create table if not exists public.time_breaks (
  uid         uuid not null,
  tenant_id   uuid not null,
  location_id uuid,
  register_id text,
  entry_uid   uuid not null,
  start_at    timestamptz not null,
  end_at      timestamptz check (end_at is null or end_at >= start_at),
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  cloud_id    bigint generated always as identity,
  primary key (tenant_id, uid)
);
create index if not exists idx_time_breaks_entry on public.time_breaks (tenant_id, entry_uid);
create index if not exists idx_time_breaks_pull on public.time_breaks (updated_at, cloud_id);

create table if not exists public.time_entry_edits (
  uid            uuid not null default gen_random_uuid(),
  tenant_id      uuid not null,
  location_id    uuid,
  register_id    text,
  entry_uid      uuid not null,
  employee_uid   uuid not null,
  edited_by      uuid,
  edited_by_name text,
  edited_at      timestamptz not null default now(),
  old_value      jsonb,
  new_value      jsonb,
  reason         text not null check (char_length(trim(reason)) >= 3),
  primary key (tenant_id, uid)
);
create index if not exists idx_time_entry_edits_entry on public.time_entry_edits (tenant_id, entry_uid);
drop trigger if exists trg_time_entry_edits_immutable on public.time_entry_edits;
create trigger trg_time_entry_edits_immutable before update or delete on public.time_entry_edits for each row execute function public.sf_block_mutation();

-- one row per punch, so a queued punch that is sent twice is applied once
create table if not exists public.time_clock_events (
  uid          uuid not null,
  tenant_id    uuid not null,
  employee_uid uuid not null,
  action       text not null,
  at           timestamptz not null,
  device_id    text,
  offline      boolean not null default false,
  problem      text,                                  -- an offline punch that could not be applied, kept for a manager
  resolved_at  timestamptz,
  result       jsonb,
  created_at   timestamptz not null default now(),
  primary key (tenant_id, uid)
);

alter table public.locations add column if not exists lat double precision;
alter table public.locations add column if not exists lng double precision;

-- ---------------------------------------------------------------- who is calling
create or replace function public.ta_tenant()
returns uuid language sql stable set search_path = public as $$
  select case auth.jwt() ->> 'kind'
           when 'staff' then nullif(auth.jwt() ->> 'staff_tenant_id', '')::uuid
           when 'manager' then public.current_tenant_id()
           when 'owner' then public.current_tenant_id() end;
$$;
create or replace function public.ta_uid()
returns uuid language sql stable set search_path = public as $$
  select case when auth.jwt() ->> 'kind' in ('staff', 'manager') then nullif(auth.jwt() ->> 'employee_uid', '')::uuid end;
$$;
create or replace function public.ta_role_name(p_role text)
returns text language sql immutable as $$ select case p_role when 'admin' then 'owner' when 'manager' then 'manager' when 'cashier' then 'employee' end $$;

-- owner | manager | employee, or null when the sign-in is not valid any more (deactivated, signed out everywhere)
create or replace function public.ta_role()
returns text language plpgsql stable security definer set search_path = public as $$
declare k text := auth.jwt() ->> 'kind'; r text;
begin
  if public.ta_tenant() is null then return null; end if;
  if k = 'owner' then return 'owner'; end if;
  select public.ta_role_name(e.role) into r from public.employees_cloud e
   where e.tenant_id = public.ta_tenant() and e.uid = public.ta_uid() and coalesce(e.is_active, true);
  if k = 'staff' and not exists (select 1 from public.staff_accounts a where a.tenant_id = public.ta_tenant() and a.employee_uid = public.ta_uid()
       and a.is_active and a.session_version = coalesce((auth.jwt() ->> 'sv')::integer, -1)) then return null; end if;
  return r;
end;
$$;

-- keys an employee can never hold, and keys only an owner may hand out
create or replace function public.ta_permission_keys()
returns table (key text, label text, manager_default boolean, sensitive boolean, managers_only boolean) language sql immutable as $$
  values ('view_pay_rates', 'See pay rates and worker type', false, true, true),
         ('edit_pay_rates', 'Change pay rates', false, true, true),
         ('view_tax_documents', 'See tax documents', false, true, true),
         ('view_costs', 'See item costs', false, true, false),
         ('clock_others', 'Clock other people in and out', true, false, false),
         ('edit_time_entries', 'Edit time entries', true, false, true),
         ('view_inventory', 'See inventory and stock alerts', true, false, false),
         ('view_sales_audit', 'See the sales audit', true, false, false),
         ('post_to_feed', 'Post announcements and pin posts', true, false, false),
         ('manage_schedule', 'Build the schedule', true, false, false),
         ('approve_shift_trades', 'Approve shift trades', true, false, false),
         ('run_inventory_count', 'Enter inventory counts', true, false, true),
         ('approve_count', 'Update inventory from a count', true, false, true),
         ('view_variance', 'See count results', true, false, true),
         ('view_shrink', 'See the shrink counter', true, false, true);
$$;

-- one person's answer wins, then their role's, then the default
create or replace function public.ta_has(p_tenant uuid, p_employee uuid, p_key text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare r text; k record; v boolean;
begin
  select public.ta_role_name(e.role) into r from public.employees_cloud e where e.tenant_id = p_tenant and e.uid = p_employee and coalesce(e.is_active, true);
  if r is null then return false; end if;
  if r = 'owner' then return true; end if;
  select * into k from public.ta_permission_keys() x where x.key = p_key;
  if k.key is null or (k.managers_only and r <> 'manager') then return false; end if;
  select p.is_granted into v from public.employee_permissions_cloud p
   where p.tenant_id = p_tenant and p.employee_uid = p_employee and p.permission_key = p_key and not p.cleared order by p.updated_at desc limit 1;
  if v is not null then return v; end if;
  select p.is_granted into v from public.role_permissions p where p.tenant_id = p_tenant and p.role = r and p.permission_key = p_key;
  return coalesce(v, r = 'manager' and k.manager_default);
end;
$$;
create or replace function public.ta_can(p_key text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare r text := public.ta_role();
begin
  if r is null then return false; end if;
  if r = 'owner' then return true; end if;
  return public.ta_has(public.ta_tenant(), public.ta_uid(), p_key);
end;
$$;
create or replace function public.ta_require(p_key text default null, p_role text default null)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if public.ta_role() is null or (p_key is not null and not public.ta_can(p_key)) or (p_role = 'owner' and public.ta_role() <> 'owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;
create or replace function public.ta_employee_name(p_tenant uuid, p_uid uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(e.name, e.username) from public.employees_cloud e where e.tenant_id = p_tenant and e.uid = p_uid;
$$;
create or replace function public.ta_settings(p_tenant uuid)
returns public.staff_settings language plpgsql stable security definer set search_path = public as $$
declare s public.staff_settings;
begin
  select * into s from public.staff_settings where tenant_id = p_tenant;
  if s.tenant_id is null then                       -- defaults, without writing from a read
    s := jsonb_populate_record(null::public.staff_settings, jsonb_build_object('tenant_id', p_tenant, 'pay_period_type', 'biweekly', 'pay_period_anchor', '2026-01-05',
      'show_estimated_pay', true, 'forgotten_after_hours', 14, 'clock_skew_minutes', 5, 'require_pin_at_pos', true, 'location_check', false, 'dms_enabled', false,
      'doc_sharing', false, 'alert_low_default', true, 'alert_zero_default', true, 'digest_hour', 8, 'quiet_start', '21:00', 'quiet_end', '07:00', 'retention_years', 4));
  end if;
  return s;
end;
$$;
create or replace function public.ta_timezone(p_tenant uuid, p_location uuid default null)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select l.timezone from public.locations l where l.tenant_id = p_tenant and (p_location is null or l.id = p_location) order by l.name limit 1), 'America/Chicago');
$$;

-- ---------------------------------------------------------------- guards on tables that other sign-ins write directly
-- Sensitive permissions decide who sees pay and tax documents, so only an owner may hand them out. A register never sends
-- them (it would hold no proof of who tapped); such a row is dropped instead of failing the register's queue.
create or replace function public.ta_guard_permission()
returns trigger language plpgsql security definer set search_path = public as $$
declare k text := auth.jwt() ->> 'kind';
begin
  if tg_op = 'UPDATE' and old.cleared and new.cleared then new.cleared := false; end if;      -- a register or older portal set it again
  if not exists (select 1 from public.ta_permission_keys() x where x.key = new.permission_key and x.sensitive) then return new; end if;
  if k is null or k = 'owner' or public.ta_role() = 'owner' then return new; end if;     -- null: server with the service role
  if k in ('manager', 'staff') then raise exception 'owner_only_permission' using errcode = '42501'; end if;
  return null;
end;
$$;
drop trigger if exists trg_ta_guard_permission on public.employee_permissions_cloud;
create trigger trg_ta_guard_permission before insert or update on public.employee_permissions_cloud for each row execute function public.ta_guard_permission();

-- Owners see everything, so a manager must not be able to make one, or take over an owner's sign-in.
create or replace function public.ta_guard_employee()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.jwt() ->> 'kind' = 'manager' and public.ta_role() is distinct from 'owner'
     and (new.role = 'admin' or (tg_op = 'UPDATE' and old.role = 'admin')) and new.uid is distinct from public.ta_uid() then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and auth.jwt() ->> 'kind' = 'manager' and new.uid = public.ta_uid() and new.role is distinct from old.role and public.ta_role() <> 'owner' then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_ta_guard_employee on public.employees_cloud;
create trigger trg_ta_guard_employee before insert or update on public.employees_cloud for each row execute function public.ta_guard_employee();

-- Time entries: a second open entry from a device that was offline is kept and flagged, and a change made straight on the
-- table by an older portal version still leaves an audit row.
create or replace function public.ta_time_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.clock_out is null and not new.deleted and exists (select 1 from public.time_clock_cloud o
         where o.tenant_id = new.tenant_id and o.employee_uid = new.employee_uid and o.clock_out is null and not o.deleted and o.uid <> new.uid) then
      new.flags := array_append(new.flags, 'double_open');
    end if;
    return new;
  end if;
  if auth.jwt() ->> 'kind' = 'manager' and coalesce(current_setting('rackd.time_edit', true), '') <> 'yes'
     and (new.clock_in, new.clock_out, new.deleted) is distinct from (old.clock_in, old.clock_out, old.deleted) then
    insert into public.time_entry_edits (tenant_id, location_id, entry_uid, employee_uid, edited_by, edited_by_name, old_value, new_value, reason)
    values (old.tenant_id, old.location_id, old.uid, old.employee_uid, public.ta_uid(), public.ta_employee_name(old.tenant_id, public.ta_uid()),
            jsonb_build_object('clock_in', old.clock_in, 'clock_out', old.clock_out, 'deleted', old.deleted),
            jsonb_build_object('clock_in', new.clock_in, 'clock_out', new.clock_out, 'deleted', new.deleted), 'No reason given (older portal version)');
    new.edited_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists trg_ta_time_guard on public.time_clock_cloud;
create trigger trg_ta_time_guard before insert or update on public.time_clock_cloud for each row execute function public.ta_time_guard();

-- ---------------------------------------------------------------- row access
do $$
declare t text;
begin
  foreach t in array array['staff_accounts', 'staff_invites', 'staff_tokens', 'employee_pay', 'staff_settings', 'role_permissions', 'time_breaks', 'time_entry_edits', 'time_clock_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
revoke all on public.time_entries from anon;
grant select on public.time_entries to authenticated;

-- registers sync breaks and edits for their own location, and read settings and role permissions
grant select, insert, update on public.time_breaks to authenticated;
drop policy if exists time_breaks_own on public.time_breaks;
create policy time_breaks_own on public.time_breaks for all to authenticated
  using (tenant_id = public.current_tenant_id() and (public.is_manager() or location_id = public.current_location_id()))
  with check (tenant_id = public.current_tenant_id() and (public.is_manager() or location_id = public.current_location_id()));
grant insert on public.time_entry_edits to authenticated;
drop policy if exists time_entry_edits_register on public.time_entry_edits;
create policy time_entry_edits_register on public.time_entry_edits for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and location_id = public.current_location_id());
grant select on public.staff_settings, public.role_permissions to authenticated;
drop policy if exists staff_settings_read on public.staff_settings;
create policy staff_settings_read on public.staff_settings for select to authenticated using (tenant_id = public.current_tenant_id());
drop policy if exists role_permissions_read on public.role_permissions;
create policy role_permissions_read on public.role_permissions for select to authenticated using (tenant_id = public.current_tenant_id());
drop trigger if exists trg_time_breaks_updated_at on public.time_breaks;
create trigger trg_time_breaks_updated_at before update on public.time_breaks for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- profile, people, permissions, settings
create or replace function public.ta_me()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); u uuid := public.ta_uid(); s public.staff_settings; o record;
begin
  perform public.ta_require();
  s := public.ta_settings(t);
  select c.uid, c.clock_in, c.location_id into o from public.time_clock_cloud c where c.tenant_id = t and c.employee_uid = u and c.clock_out is null and not c.deleted order by c.clock_in desc limit 1;
  return jsonb_build_object(
    'uid', u, 'name', public.ta_employee_name(t, u), 'role', public.ta_role(), 'timezone', public.ta_timezone(t),
    'permissions', (select jsonb_object_agg(k.key, public.ta_can(k.key)) from public.ta_permission_keys() k),
    'locations', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'timezone', l.timezone, 'lat', l.lat, 'lng', l.lng) order by l.name), '[]'::jsonb) from public.locations l where l.tenant_id = t),
    'settings', to_jsonb(s) - 'cloud_id' - 'tenant_id' - 'updated_at',
    'open_entry', case when o.uid is null then null else jsonb_build_object('uid', o.uid, 'clock_in', o.clock_in, 'location_id', o.location_id,
      'break_start', (select b.start_at from public.time_breaks b where b.tenant_id = t and b.entry_uid = o.uid and b.end_at is null and not b.deleted limit 1)) end);
end;
$$;

create or replace function public.ta_people()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); v_lead boolean; v_pay boolean;
begin
  perform public.ta_require();
  v_lead := public.ta_role() in ('owner', 'manager');
  v_pay := public.ta_can('view_pay_rates');
  return coalesce((select jsonb_agg(
      jsonb_build_object('uid', e.uid, 'name', coalesce(e.name, e.username), 'role', public.ta_role_name(e.role))
      || case when not v_lead then '{}'::jsonb else jsonb_build_object('active', coalesce(e.is_active, true),
           'clocked_in', exists (select 1 from public.time_clock_cloud c where c.tenant_id = t and c.employee_uid = e.uid and c.clock_out is null and not c.deleted),
           'app', case when a.employee_uid is not null and a.is_active then 'active' when a.employee_uid is not null then 'off'
                       when exists (select 1 from public.staff_invites i where i.tenant_id = t and i.employee_uid = e.uid and i.used_at is null and i.expires_at > now()) then 'invited' else 'none' end,
           'email', a.email) end
      || case when v_pay then jsonb_build_object('pay', coalesce(to_jsonb(p) - 'tenant_id' - 'employee_uid', '{}'::jsonb)) else '{}'::jsonb end
      order by coalesce(e.name, e.username))
    from public.employees_cloud e
    left join public.staff_accounts a on a.tenant_id = t and a.employee_uid = e.uid
    left join public.employee_pay p on p.tenant_id = t and p.employee_uid = e.uid
   where e.tenant_id = t and (v_lead or coalesce(e.is_active, true))), '[]'::jsonb);
end;
$$;

create or replace function public.ta_permissions()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant();
begin
  perform public.ta_require(null, 'owner');
  return jsonb_build_object(
    'keys', (select jsonb_agg(to_jsonb(k)) from public.ta_permission_keys() k),
    'roles', (select jsonb_object_agg(r, (select jsonb_object_agg(k.key, coalesce((select p.is_granted from public.role_permissions p where p.tenant_id = t and p.role = r and p.permission_key = k.key),
                r = 'manager' and k.manager_default)) from public.ta_permission_keys() k)) from unnest(array['manager', 'employee']) r),
    'people', coalesce((select jsonb_agg(jsonb_build_object('uid', e.uid, 'name', coalesce(e.name, e.username), 'role', public.ta_role_name(e.role),
                'own', coalesce((select jsonb_object_agg(p.permission_key, p.is_granted) from public.employee_permissions_cloud p where p.tenant_id = t and p.employee_uid = e.uid and not p.cleared), '{}'::jsonb),
                'effective', (select jsonb_object_agg(k.key, public.ta_has(t, e.uid, k.key)) from public.ta_permission_keys() k)) order by e.name)
              from public.employees_cloud e where e.tenant_id = t and coalesce(e.is_active, true)), '[]'::jsonb));
end;
$$;

-- p_granted null = go back to the role's answer
create or replace function public.ta_permission_set(p_key text, p_granted boolean, p_role text default null, p_employee uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant();
begin
  perform public.ta_require(null, 'owner');
  if not exists (select 1 from public.ta_permission_keys() k where k.key = p_key) then raise exception 'unknown_permission'; end if;
  if p_role is not null then
    insert into public.role_permissions (tenant_id, role, permission_key, is_granted) values (t, p_role, p_key, p_granted)
      on conflict (tenant_id, role, permission_key) do update set is_granted = excluded.is_granted, updated_at = now();
  else
    if not exists (select 1 from public.employees_cloud e where e.tenant_id = t and e.uid = p_employee) then raise exception 'employee_not_found'; end if;
    if p_granted is null then update public.employee_permissions_cloud set cleared = true, is_granted = false, updated_at = now() where tenant_id = t and employee_uid = p_employee and permission_key = p_key and not cleared;
    else
      update public.employee_permissions_cloud set is_granted = p_granted, cleared = false, updated_at = now() where tenant_id = t and employee_uid = p_employee and permission_key = p_key;
      if not found then insert into public.employee_permissions_cloud (uid, tenant_id, employee_uid, permission_key, is_granted) values (gen_random_uuid(), t, p_employee, p_key, p_granted); end if;
    end if;
  end if;
end;
$$;

create or replace function public.ta_settings_save(p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); s public.staff_settings;
begin
  perform public.ta_require(null, 'owner');
  s := jsonb_populate_record(public.ta_settings(t), p_patch - 'tenant_id' - 'updated_at' - 'cloud_id');
  insert into public.staff_settings (tenant_id, pay_period_type, pay_period_anchor, show_estimated_pay, forgotten_after_hours, clock_skew_minutes, require_pin_at_pos, location_check, dms_enabled,
      doc_sharing, alert_low_default, alert_zero_default, digest_hour, quiet_start, quiet_end, retention_years)
  values (t, s.pay_period_type, s.pay_period_anchor, s.show_estimated_pay, s.forgotten_after_hours, s.clock_skew_minutes, s.require_pin_at_pos, s.location_check, s.dms_enabled,
      s.doc_sharing, s.alert_low_default, s.alert_zero_default, s.digest_hour, s.quiet_start, s.quiet_end, s.retention_years)
  on conflict (tenant_id) do update set pay_period_type = excluded.pay_period_type, pay_period_anchor = excluded.pay_period_anchor, show_estimated_pay = excluded.show_estimated_pay,
      forgotten_after_hours = excluded.forgotten_after_hours, clock_skew_minutes = excluded.clock_skew_minutes, require_pin_at_pos = excluded.require_pin_at_pos, location_check = excluded.location_check,
      dms_enabled = excluded.dms_enabled, doc_sharing = excluded.doc_sharing, alert_low_default = excluded.alert_low_default, alert_zero_default = excluded.alert_zero_default,
      digest_hour = excluded.digest_hour, quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end, retention_years = excluded.retention_years, updated_at = now();
  return to_jsonb(public.ta_settings(t)) - 'cloud_id' - 'tenant_id';
end;
$$;

-- Where a store is, for the optional distance check at clock-in. Both empty turns the check off for that store.
create or replace function public.ta_place_save(p_location uuid, p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ta_require(null, 'owner');
  if (p_lat is null) <> (p_lng is null) or abs(coalesce(p_lat, 0)) > 90 or abs(coalesce(p_lng, 0)) > 180 then raise exception 'position_invalid'; end if;
  update public.locations set lat = p_lat, lng = p_lng where id = p_location and tenant_id = public.ta_tenant();
  if not found then raise exception 'location_required'; end if;
end;
$$;

create or replace function public.ta_pay_save(p_employee uuid, p_patch jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); p public.employee_pay; d jsonb;
begin
  perform public.ta_require('edit_pay_rates');
  if p_employee = public.ta_uid() and public.ta_role() <> 'owner' then raise exception 'cannot_change_own_pay' using errcode = '42501'; end if;
  if not exists (select 1 from public.employees_cloud e where e.tenant_id = t and e.uid = p_employee) then raise exception 'employee_not_found'; end if;
  for d in select * from jsonb_array_elements(coalesce(p_patch -> 'deductions', '[]'::jsonb)) loop
    if d ->> 'kind' not in ('flat', 'percent') or (d ->> 'amount')::numeric < 0 or (d ->> 'kind' = 'percent' and (d ->> 'amount')::numeric > 100) or coalesce(trim(d ->> 'name'), '') = '' then
      raise exception 'deduction_invalid';
    end if;
  end loop;
  insert into public.employee_pay (tenant_id, employee_uid) values (t, p_employee) on conflict do nothing;
  select * into p from public.employee_pay where tenant_id = t and employee_uid = p_employee;
  p := jsonb_populate_record(p, p_patch - 'tenant_id' - 'employee_uid');
  update public.employee_pay set hourly_rate_cents = p.hourly_rate_cents, worker_type = p.worker_type, overtime_rule = p.overtime_rule, show_pay = p.show_pay, deductions = p.deductions,
         updated_at = now(), updated_by = public.ta_uid() where tenant_id = t and employee_uid = p_employee;
end;
$$;

-- My own pay facts, if the owner lets staff see estimates.
create or replace function public.ta_my_pay()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); p public.employee_pay;
begin
  perform public.ta_require();
  select * into p from public.employee_pay where tenant_id = t and employee_uid = public.ta_uid();
  if p.employee_uid is null or not p.show_pay or not (public.ta_settings(t)).show_estimated_pay then
    return jsonb_build_object('visible', false, 'overtime_rule', coalesce(p.overtime_rule, 'weekly_over_40'));
  end if;
  return jsonb_build_object('visible', true, 'hourly_rate_cents', p.hourly_rate_cents, 'worker_type', p.worker_type, 'overtime_rule', p.overtime_rule, 'deductions', p.deductions);
end;
$$;

-- ---------------------------------------------------------------- time clock
create or replace function public.ta_clock(p_action text, p_event uuid, p_employee uuid default null, p_at timestamptz default null, p_device_now timestamptz default null,
                                           p_device text default null, p_location uuid default null, p_note text default null, p_distance_m integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t uuid := public.ta_tenant(); v_emp uuid := coalesce(p_employee, public.ta_uid()); s public.staff_settings; v_loc uuid := p_location;
  v_offline boolean := p_at is not null; v_at timestamptz := least(coalesce(p_at, now()), now()); v_flags text[] := '{}'; v_problem text;
  o public.time_clock_cloud; b public.time_breaks; v_uid uuid; v_result jsonb;
begin
  perform public.ta_require();
  if v_emp is null then raise exception 'employee_required'; end if;
  if v_emp is distinct from public.ta_uid() then perform public.ta_require('clock_others'); end if;
  if not exists (select 1 from public.employees_cloud e where e.tenant_id = t and e.uid = v_emp and coalesce(e.is_active, true)) then raise exception 'employee_not_found'; end if;
  if p_action not in ('in', 'out', 'break_start', 'break_end') then raise exception 'action_invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended(t::text || v_emp::text, 0));
  select e.result into v_result from public.time_clock_events e where e.tenant_id = t and e.uid = p_event;
  if found then return v_result; end if;                       -- the same punch again: same answer, nothing new

  s := public.ta_settings(t);
  if v_offline then v_flags := v_flags || 'offline'::text; end if;
  if v_offline and (p_at > now() + interval '1 minute' or abs(extract(epoch from now() - coalesce(p_device_now, now()))) > s.clock_skew_minutes * 60) then v_flags := v_flags || 'clock_skew'::text; end if;
  if s.location_check and p_distance_m is not null and p_distance_m > 250 then v_flags := v_flags || 'away'::text; end if;

  select * into o from public.time_clock_cloud c where c.tenant_id = t and c.employee_uid = v_emp and c.clock_out is null and not c.deleted order by c.clock_in desc limit 1;
  if o.uid is not null then
    select * into b from public.time_breaks x where x.tenant_id = t and x.entry_uid = o.uid and x.end_at is null and not x.deleted order by x.start_at desc limit 1;
  end if;

  if p_action = 'in' then
    if v_loc is null then select case when count(*) = 1 then min(l.id::text)::uuid end into v_loc from public.locations l where l.tenant_id = t; end if;
    if v_loc is null then raise exception 'location_required'; end if;
    if not exists (select 1 from public.locations l where l.id = v_loc and l.tenant_id = t) then raise exception 'location_required'; end if;
    if o.uid is not null then v_problem := 'already_clocked_in';
    elsif exists (select 1 from public.time_clock_cloud c where c.tenant_id = t and c.employee_uid = v_emp and not c.deleted and v_at >= c.clock_in and v_at < c.clock_out) then v_problem := 'overlaps_entry';
    else
      v_uid := gen_random_uuid();
      insert into public.time_clock_cloud (uid, tenant_id, location_id, register_id, employee_uid, employee_name, clock_in, source, device_id, notes, flags)
      values (v_uid, t, v_loc, 'staff-app', v_emp, public.ta_employee_name(t, v_emp), v_at, 'staff_app', left(p_device, 100), left(nullif(trim(p_note), ''), 300), v_flags);
    end if;
  elsif o.uid is null then v_problem := 'not_clocked_in';
  elsif v_at < o.clock_in then v_problem := 'before_clock_in';
  else
    v_uid := o.uid;
    if p_action = 'out' then
      update public.time_breaks set end_at = greatest(start_at, v_at), register_id = 'staff-app' where tenant_id = t and entry_uid = o.uid and end_at is null and not deleted;
      update public.time_clock_cloud set clock_out = v_at, flags = array(select distinct f from unnest(flags || v_flags) f), notes = coalesce(left(nullif(trim(p_note), ''), 300), notes),
             source = coalesce(source, 'pos'), register_id = 'staff-app', updated_at = now()     -- a register skips rows it wrote itself, so the writer is recorded
       where tenant_id = t and uid = o.uid;
    elsif p_action = 'break_start' then
      if b.uid is not null then v_problem := 'already_on_break';
      else insert into public.time_breaks (uid, tenant_id, location_id, register_id, entry_uid, start_at) values (gen_random_uuid(), t, o.location_id, 'staff-app', o.uid, v_at); end if;
    else
      if b.uid is null then v_problem := 'not_on_break';
      elsif v_at < b.start_at then v_problem := 'before_clock_in';
      else update public.time_breaks set end_at = v_at, register_id = 'staff-app' where tenant_id = t and uid = b.uid; end if;
    end if;
    if v_problem is null and p_action <> 'out' and cardinality(v_flags) > 0 then
      update public.time_clock_cloud set flags = array(select distinct f from unnest(flags || v_flags) f), updated_at = now() where tenant_id = t and uid = o.uid;
    end if;
  end if;

  v_result := case when v_problem is null then jsonb_build_object('ok', true, 'entry', v_uid, 'at', v_at, 'flags', to_jsonb(v_flags)) else jsonb_build_object('ok', false, 'error', v_problem) end;
  if v_problem is null or v_offline then            -- an offline punch that did not fit is kept for a manager to sort out
    insert into public.time_clock_events (uid, tenant_id, employee_uid, action, at, device_id, offline, problem, result) values (p_event, t, v_emp, p_action, v_at, left(p_device, 100), v_offline, v_problem, v_result);
  end if;
  return v_result;
end;
$$;

-- Entries that touch [p_start, p_end). Yourself by default; p_all needs a time or pay permission.
create or replace function public.ta_time_entries(p_start timestamptz, p_end timestamptz, p_employee uuid default null, p_all boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); v_emp uuid := coalesce(p_employee, public.ta_uid()); h integer;
begin
  perform public.ta_require();
  if p_all or v_emp is distinct from public.ta_uid() then
    if not (public.ta_can('edit_time_entries') or public.ta_can('clock_others') or public.ta_can('view_pay_rates')) then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  if p_end - p_start > interval '400 days' then raise exception 'range_too_long'; end if;
  h := (public.ta_settings(t)).forgotten_after_hours;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'uid', c.uid, 'employee_uid', c.employee_uid, 'employee_name', coalesce(public.ta_employee_name(t, c.employee_uid), c.employee_name), 'location_id', c.location_id,
      'clock_in', c.clock_in, 'clock_out', c.clock_out, 'source', coalesce(c.source, case when c.register_id = 'manager' then 'manager_edit' else 'pos' end), 'notes', c.notes,
      'flags', to_jsonb(c.flags || case when c.clock_out is null and now() - c.clock_in > make_interval(hours => h) then array['forgotten'] else '{}'::text[] end),
      'edited', c.edited_at is not null or exists (select 1 from public.time_entry_edits x where x.tenant_id = t and x.entry_uid = c.uid),
      'breaks', coalesce((select jsonb_agg(jsonb_build_object('start', b.start_at, 'end', b.end_at) order by b.start_at) from public.time_breaks b where b.tenant_id = t and b.entry_uid = c.uid and not b.deleted), '[]'::jsonb))
      order by c.clock_in)
    from public.time_clock_cloud c
   where c.tenant_id = t and not c.deleted and (p_all or c.employee_uid = v_emp) and c.clock_in < p_end and coalesce(c.clock_out, now()) >= p_start), '[]'::jsonb);
end;
$$;

-- Create (p_uid null), change or remove an entry. Always needs a reason, always leaves an audit row.
create or replace function public.ta_entry_edit(p_uid uuid, p_reason text, p_clock_in timestamptz default null, p_clock_out timestamptz default null,
                                                p_employee uuid default null, p_location uuid default null, p_delete boolean default false, p_breaks jsonb default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); o public.time_clock_cloud; v_uid uuid := coalesce(p_uid, gen_random_uuid()); v_emp uuid; v_loc uuid; x jsonb; v_old jsonb;
begin
  perform public.ta_require('edit_time_entries');
  if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  perform set_config('rackd.time_edit', 'yes', true);
  if p_uid is not null then
    select * into o from public.time_clock_cloud where tenant_id = t and uid = p_uid and not deleted for update;
    if o.uid is null then raise exception 'entry_not_found'; end if;
  end if;
  v_emp := coalesce(o.employee_uid, p_employee);
  v_loc := coalesce(o.location_id, p_location, (select case when count(*) = 1 then min(l.id::text)::uuid end from public.locations l where l.tenant_id = t));
  if v_emp = public.ta_uid() and public.ta_role() <> 'owner' then raise exception 'cannot_edit_own_time' using errcode = '42501'; end if;
  if not exists (select 1 from public.employees_cloud e where e.tenant_id = t and e.uid = v_emp) then raise exception 'employee_not_found'; end if;
  if not p_delete then
    if p_clock_in is null then raise exception 'clock_in_required'; end if;
    if p_clock_out is not null and p_clock_out <= p_clock_in then raise exception 'out_before_in'; end if;
    if greatest(p_clock_in, p_clock_out) > now() + interval '1 minute' then raise exception 'in_the_future'; end if;
    if exists (select 1 from public.time_clock_cloud c where c.tenant_id = t and c.employee_uid = v_emp and not c.deleted and c.uid <> v_uid
         and p_clock_in < coalesce(c.clock_out, 'infinity') and c.clock_in < coalesce(p_clock_out, 'infinity')) then raise exception 'overlaps_entry'; end if;
  end if;
  v_old := case when o.uid is null then null else jsonb_build_object('clock_in', o.clock_in, 'clock_out', o.clock_out, 'breaks',
      (select jsonb_agg(jsonb_build_object('start', b.start_at, 'end', b.end_at) order by b.start_at) from public.time_breaks b where b.tenant_id = t and b.entry_uid = o.uid and not b.deleted)) end;
  if o.uid is null then
    if p_delete then raise exception 'entry_not_found'; end if;
    if v_loc is null or not exists (select 1 from public.locations l where l.id = v_loc and l.tenant_id = t) then raise exception 'location_required'; end if;
    insert into public.time_clock_cloud (uid, tenant_id, location_id, register_id, employee_uid, employee_name, clock_in, clock_out, source, edited_at)
    values (v_uid, t, v_loc, 'manager', v_emp, public.ta_employee_name(t, v_emp), p_clock_in, p_clock_out, 'manager_edit', now());
  elsif p_delete then update public.time_clock_cloud set deleted = true, source = coalesce(source, 'pos'), register_id = 'manager', edited_at = now(), updated_at = now() where tenant_id = t and uid = v_uid;
  else update public.time_clock_cloud set clock_in = p_clock_in, clock_out = p_clock_out, source = coalesce(source, 'pos'), register_id = 'manager', edited_at = now(), updated_at = now() where tenant_id = t and uid = v_uid;
  end if;
  if p_breaks is not null and not p_delete then
    update public.time_breaks set deleted = true, register_id = 'manager' where tenant_id = t and entry_uid = v_uid and not deleted;
    for x in select * from jsonb_array_elements(p_breaks) loop
      if (x ->> 'start')::timestamptz < p_clock_in or (x ->> 'end')::timestamptz > coalesce(p_clock_out, now()) or (x ->> 'end')::timestamptz < (x ->> 'start')::timestamptz then raise exception 'break_outside_shift'; end if;
      insert into public.time_breaks (uid, tenant_id, location_id, register_id, entry_uid, start_at, end_at) values (gen_random_uuid(), t, v_loc, 'manager', v_uid, (x ->> 'start')::timestamptz, (x ->> 'end')::timestamptz);
    end loop;
  end if;
  insert into public.time_entry_edits (tenant_id, location_id, entry_uid, employee_uid, edited_by, edited_by_name, old_value, new_value, reason)
  values (t, v_loc, v_uid, v_emp, public.ta_uid(), coalesce(public.ta_employee_name(t, public.ta_uid()), 'Owner'), v_old,
          case when p_delete then jsonb_build_object('deleted', true) else jsonb_build_object('clock_in', p_clock_in, 'clock_out', p_clock_out, 'breaks', p_breaks) end, trim(p_reason));
  perform set_config('rackd.time_edit', '', true);
  return v_uid;
end;
$$;

create or replace function public.ta_time_edits(p_start timestamptz, p_end timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ta_require('edit_time_entries');
  return coalesce((select jsonb_agg(to_jsonb(x) - 'tenant_id' || jsonb_build_object('employee_name', public.ta_employee_name(x.tenant_id, x.employee_uid)) order by x.edited_at desc)
    from public.time_entry_edits x where x.tenant_id = public.ta_tenant() and x.edited_at >= p_start and x.edited_at < p_end), '[]'::jsonb);
end;
$$;

-- What a manager should look at: offline punches that did not fit, clock skew, open too long, two open entries.
create or replace function public.ta_time_review()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); h integer;
begin
  perform public.ta_require('edit_time_entries');
  h := (public.ta_settings(t)).forgotten_after_hours;
  return jsonb_build_object(
    'punches', coalesce((select jsonb_agg(jsonb_build_object('uid', e.uid, 'employee_name', public.ta_employee_name(t, e.employee_uid), 'action', e.action, 'at', e.at, 'problem', e.problem) order by e.at desc)
       from public.time_clock_events e where e.tenant_id = t and e.problem is not null and e.resolved_at is null), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('uid', c.uid, 'employee_uid', c.employee_uid, 'employee_name', public.ta_employee_name(t, c.employee_uid), 'clock_in', c.clock_in, 'clock_out', c.clock_out,
         'flags', to_jsonb(c.flags || case when c.clock_out is null and now() - c.clock_in > make_interval(hours => h) then array['forgotten'] else '{}'::text[] end)) order by c.clock_in desc)
       from public.time_clock_cloud c where c.tenant_id = t and not c.deleted and c.edited_at is null and c.clock_in > now() - interval '60 days'
        and (c.flags && array['clock_skew', 'double_open', 'away'] or (c.clock_out is null and now() - c.clock_in > make_interval(hours => h)))), '[]'::jsonb));
end;
$$;
create or replace function public.ta_punch_resolve(p_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ta_require('edit_time_entries');
  update public.time_clock_events set resolved_at = now() where tenant_id = public.ta_tenant() and uid = p_uid;
end;
$$;

-- ---------------------------------------------------------------- invites and accounts
create or replace function public.ta_hash(p text) returns text language sql immutable set search_path = public, extensions as $$ select encode(digest(p, 'sha256'), 'hex') $$;

-- Returns the code once. The server keeps only its hash.
create or replace function public.ta_invite(p_employee uuid, p_email text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare t uuid := public.ta_tenant(); r text; v_code text; v_email text := lower(trim(p_email));
begin
  perform public.ta_require();
  if public.ta_role() not in ('owner', 'manager') then raise exception 'forbidden' using errcode = '42501'; end if;
  select public.ta_role_name(e.role) into r from public.employees_cloud e where e.tenant_id = t and e.uid = p_employee and coalesce(e.is_active, true);
  if r is null then raise exception 'employee_not_found'; end if;
  if r <> 'employee' and public.ta_role() <> 'owner' then raise exception 'owner_only' using errcode = '42501'; end if;     -- an invite sets a new password
  if v_email !~ '^[^@ ]+@[^@ ]+\.[^@ ]+$' then raise exception 'email_invalid'; end if;
  if exists (select 1 from public.staff_accounts a where a.email = v_email and (a.tenant_id, a.employee_uid) is distinct from (t, p_employee)) then raise exception 'email_in_use'; end if;
  v_code := upper(encode(gen_random_bytes(6), 'hex'));
  update public.staff_invites set expires_at = now() where tenant_id = t and employee_uid = p_employee and used_at is null and expires_at > now();
  insert into public.staff_invites (tenant_id, employee_uid, email, code_hash, expires_at, created_by) values (t, p_employee, v_email, public.ta_hash(v_code), now() + interval '7 days', public.ta_uid());
  return jsonb_build_object('code', substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4) || '-' || substr(v_code, 9, 4), 'email', v_email, 'expires_at', now() + interval '7 days');
end;
$$;

-- Turning app access off signs every device out. Time and pay history stay.
create or replace function public.ta_account_set(p_employee uuid, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); r text;
begin
  perform public.ta_require();
  select public.ta_role_name(e.role) into r from public.employees_cloud e where e.tenant_id = t and e.uid = p_employee;
  if public.ta_role() not in ('owner', 'manager') or (r <> 'employee' and public.ta_role() <> 'owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.staff_accounts set is_active = p_active, session_version = session_version + 1 where tenant_id = t and employee_uid = p_employee;
  update public.staff_tokens set used_at = now() where tenant_id = t and employee_uid = p_employee and used_at is null;
end;
$$;

-- service role only: used by the staff-app function
create or replace function public.staff_accept_invite(p_code text, p_email text, p_password_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.staff_invites;
begin
  select * into i from public.staff_invites where code_hash = public.ta_hash(upper(regexp_replace(p_code, '[^0-9A-Za-z]', '', 'g'))) and used_at is null and expires_at > now() for update;
  if i.id is null or i.email <> lower(trim(p_email)) then raise exception 'invite_invalid'; end if;
  update public.staff_invites set used_at = now() where id = i.id;
  insert into public.staff_accounts (tenant_id, employee_uid, email, password_hash) values (i.tenant_id, i.employee_uid, i.email, p_password_hash)
    on conflict (tenant_id, employee_uid) do update set email = excluded.email, password_hash = excluded.password_hash, is_active = true, session_version = public.staff_accounts.session_version + 1;
  return jsonb_build_object('tenant_id', i.tenant_id, 'employee_uid', i.employee_uid);
end;
$$;
-- a refresh token or email link works once; using it twice signs the person out everywhere (it was copied)
create or replace function public.staff_use_token(p_token text, p_kind text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.staff_tokens;
begin
  select * into k from public.staff_tokens where token_hash = public.ta_hash(p_token) and kind = p_kind for update;
  if k.token_hash is null or k.expires_at < now() then return null; end if;
  if k.used_at is not null then
    if p_kind = 'refresh' and k.used_at < now() - interval '60 seconds' then
      update public.staff_accounts set session_version = session_version + 1 where tenant_id = k.tenant_id and employee_uid = k.employee_uid;
      update public.staff_tokens set used_at = coalesce(used_at, now()) where tenant_id = k.tenant_id and employee_uid = k.employee_uid;
      return null;
    elsif p_kind = 'magic' then return null; end if;           -- within a minute: a lost reply being retried
  end if;
  update public.staff_tokens set used_at = coalesce(used_at, now()) where token_hash = k.token_hash;
  return jsonb_build_object('tenant_id', k.tenant_id, 'employee_uid', k.employee_uid, 'device_id', k.device_id);
end;
$$;

-- Supabase grants new functions to anon and authenticated by default, so rights are set explicitly:
-- ta_* functions the apps call: any signed-in token (each checks the caller). Helpers and staff_*: server only.
create or replace function public.ta_lock_functions()
returns void language plpgsql set search_path = public as $$
declare f record; helpers text[] := array['ta_has', 'ta_employee_name', 'ta_settings', 'ta_timezone', 'ta_hash', 'ta_lock_functions', 'ta_guard_permission', 'ta_guard_employee', 'ta_time_guard',
  'ta_notify', 'ta_notify_role', 'ta_stock_alert', 'ta_shift_warnings', 'ta_channel_ok', 'ta_digest_run', 'ta_housekeeping', 'ta_week_start'];
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'ta\_%' or p.proname like 'ct\_%' or p.proname like 'staff\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.proname not like 'staff\_%' and f.proname <> all (helpers) and f.proname not like 'ct\_x\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end;
$$;
select public.ta_lock_functions();
