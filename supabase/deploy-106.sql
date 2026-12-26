-- 106: printed count sheets, manager count entry, count results and the shrink counter.
-- Depends on 100 (stock ledger), 103 (packs), 104 and 105 (team). Reversed by down/106_down.sql.
-- Registers read and write their own location's rows. Everyone else goes through the ct_ functions, and no function returns
-- an expected quantity, cost or difference before a count is submitted, or to anyone without view_variance.

create table if not exists public.count_sessions (
  uid uuid not null, tenant_id uuid not null, location_id uuid not null, register_id text,
  category_uid uuid, category_name text not null, status text not null default 'generated' check (status in ('generated', 'counting', 'review', 'completed', 'cancelled')),
  options jsonb not null default '{}', generated_by uuid, generated_by_name text, generated_at timestamptz not null default now(),
  snapshot_taken_at timestamptz not null default now(), snapshot_register text,         -- the register whose own stock was the snapshot; null = the cloud ledger
  approved_by uuid, approved_by_name text, approved_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), cloud_id bigint generated always as identity, primary key (tenant_id, uid));
create table if not exists public.count_session_items (
  uid uuid not null, tenant_id uuid not null, location_id uuid not null, register_id text, session_uid uuid not null,
  product_id bigint, barcode text, item_name text not null, category text, vendor text, pack_name text, pack_units integer, sort_index integer not null,
  expected_base_units_at_snapshot integer not null default 0, unit_cost_snapshot numeric(12,4) not null default 0, unit_price_snapshot numeric(12,2) not null default 0,
  snapshot_at timestamptz not null default now(), write_in boolean not null default false, placeholder boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), cloud_id bigint generated always as identity, primary key (tenant_id, uid));
create index if not exists idx_count_items_session on public.count_session_items (tenant_id, session_uid);
create index if not exists idx_count_items_barcode on public.count_session_items (tenant_id, location_id, barcode);
-- Every value ever entered. The newest one per item and kind counts.
create table if not exists public.count_entries (
  uid uuid not null, tenant_id uuid not null, location_id uuid not null, register_id text, session_uid uuid not null, item_uid uuid not null,
  entry_type text not null check (entry_type in ('count', 'recount')), counted_base_units integer check (counted_base_units between 0 and 10000000),
  entered_by uuid, entered_by_name text, entered_at timestamptz not null, device_id text, source text not null check (source in ('staff_app', 'pos', 'portal')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), cloud_id bigint generated always as identity, primary key (tenant_id, uid));
create index if not exists idx_count_entries_item on public.count_entries (tenant_id, session_uid, item_uid);
-- Every Yes and No, with what the person saw.
create table if not exists public.count_reviews (
  uid uuid not null, tenant_id uuid not null, location_id uuid not null, register_id text, session_uid uuid not null, item_uid uuid not null,
  answer text not null check (answer in ('yes', 'no')), expected integer not null, counted integer not null, delta integer not null, reason_code text, note text,
  answered_by uuid, answered_by_name text, answered_at timestamptz not null, device_id text, source text not null check (source in ('staff_app', 'pos', 'portal')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), cloud_id bigint generated always as identity, primary key (tenant_id, uid));
create index if not exists idx_count_reviews_item on public.count_reviews (tenant_id, session_uid, item_uid);
-- What the shrink counter adds up. From a count: uid = the count item, and so is its stock movement, which is why a count can
-- never be applied twice, whichever devices answer it. From a manual change with a shrink reason: session_uid is null.
create table if not exists public.count_adjustments (
  uid uuid not null, tenant_id uuid not null, location_id uuid not null, register_id text, session_uid uuid, product_id bigint, barcode text,
  item_name text not null, category text, vendor text, delta_units integer not null check (delta_units <> 0), counted_units integer, counted_at timestamptz,
  unit_cost numeric(12,4) not null default 0, unit_price numeric(12,2) not null default 0, reason_code text not null default 'count_correction', note text,
  posted_at timestamptz not null, posted_by uuid, posted_by_name text, source text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), cloud_id bigint generated always as identity, primary key (tenant_id, uid),
  constraint count_adjustment_from_count check (session_uid is null or (counted_units is not null and counted_at is not null)));
create index if not exists idx_count_adjustments_posted on public.count_adjustments (tenant_id, posted_at);
create index if not exists idx_count_adjustments_barcode on public.count_adjustments (tenant_id, location_id, barcode, counted_at) where session_uid is not null;
-- thresholds: {"category name": percent of sales, "*": every other category}. reasons: codes offered with an answer, null = all.
create table if not exists public.count_settings (
  tenant_id uuid primary key, thresholds jsonb not null default '{}', reasons jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), cloud_id bigint generated always as identity);

do $$
declare x text;
begin
  foreach x in array array['count_sessions', 'count_session_items', 'count_entries', 'count_reviews', 'count_adjustments', 'count_settings'] loop
    execute format('alter table public.%I enable row level security', x);
    execute format('revoke all on public.%I from anon, authenticated', x);
    execute format('grant all on public.%I to service_role', x);
    if x <> 'count_settings' then
      execute format('create index if not exists %I on public.%I (updated_at, cloud_id)', 'idx_' || x || '_pull', x);
      execute format('grant select, insert%s on public.%I to authenticated', case when x = 'count_sessions' then ', update' else '' end, x);
      execute format('drop policy if exists %I on public.%I', x || '_register', x);
      execute format('create policy %I on public.%I for all to authenticated using (tenant_id = public.current_tenant_id() and location_id = public.current_location_id() and not public.is_manager())
        with check (tenant_id = public.current_tenant_id() and location_id = public.current_location_id() and not public.is_manager())', x || '_register', x);
    end if;
  end loop;
  foreach x in array array['count_entries', 'count_reviews', 'count_adjustments'] loop
    execute format('drop trigger if exists %I on public.%I', 'trg_' || x || '_immutable', x);
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.sf_block_mutation()', 'trg_' || x || '_immutable', x);
  end loop;
end $$;
grant select on public.count_settings to authenticated;
drop policy if exists count_settings_read on public.count_settings;
create policy count_settings_read on public.count_settings for select to authenticated using (tenant_id = public.current_tenant_id() and not public.is_manager());
drop trigger if exists trg_count_settings_updated_at on public.count_settings;
create trigger trg_count_settings_updated_at before update on public.count_settings for each row execute function public.set_updated_at();

-- A device that was offline can send an old status late. A count only moves forward.
create or replace function public.ct_x_forward()
returns trigger language plpgsql set search_path = public as $$
declare ranks text[] := array['generated', 'counting', 'review', 'cancelled', 'completed'];
begin
  if array_position(ranks, new.status) < array_position(ranks, old.status) then new.status := old.status; end if;
  if old.approved_at is not null then new.approved_at := old.approved_at; new.approved_by := old.approved_by; new.approved_by_name := old.approved_by_name; end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists trg_count_sessions_forward on public.count_sessions;
create trigger trg_count_sessions_forward before update on public.count_sessions for each row execute function public.ct_x_forward();

-- Registers read the daily sales of the store's other registers, so shrink as a percent of sales is the same everywhere.
alter table public.daily_sales_summary add column if not exists cloud_id bigint generated always as identity;
create index if not exists idx_daily_sales_pull on public.daily_sales_summary (updated_at, cloud_id);

-- ---------------------------------------------------------------- stock ledger
-- The sum of every movement, as in 100, except that an applied count is a fixed point: stock is the counted number plus what
-- moved after it was counted. A sale that an offline register reports later, but that happened before the count, was already
-- missing from the shelf when it was counted, so it no longer changes the total.
create or replace function public.ct_x_ledger(p_tenant uuid, p_location uuid)
returns table (barcode text, total bigint, has_baseline boolean) language sql stable security definer set search_path = public as $$
  with fixed as (
    select distinct on (a.barcode) a.barcode, a.counted_units, a.counted_at from public.count_adjustments a
     where a.tenant_id = p_tenant and a.location_id = p_location and a.session_uid is not null and a.barcode is not null
       and not exists (select 1 from public.stock_movements_cloud b where b.tenant_id = p_tenant and b.location_id = p_location and b.barcode = a.barcode and b.reason = 'baseline' and b.created_at > a.counted_at)
     order by a.barcode, a.counted_at desc)
  select m.barcode, (coalesce(max(f.counted_units), 0) + coalesce(sum(m.delta) filter (where f.barcode is null or m.created_at > f.counted_at), 0))::bigint, bool_or(m.reason = 'baseline') or bool_or(f.barcode is not null)
    from public.stock_movements_cloud m left join fixed f on f.barcode = m.barcode
   where m.tenant_id = p_tenant and m.location_id = p_location and m.barcode is not null group by m.barcode;
$$;
create or replace function public.location_stock_ledger()
returns table (barcode text, total bigint, has_baseline boolean) language sql stable security definer set search_path = public as $$
  select * from public.ct_x_ledger(public.current_tenant_id(), public.current_location_id());
$$;
revoke all on function public.location_stock_ledger() from public, anon;
grant execute on function public.location_stock_ledger() to authenticated;

create or replace function public.ct_x_stock(p_tenant uuid, p_location uuid)
returns table (barcode text, product_id bigint, name text, category text, vendor text, cost numeric, price numeric, on_hand integer, has_variants boolean) language sql stable security definer set search_path = public as $$
  select i.barcode, i.product_id, i.name, i.category, i.vendor, coalesce(i.cost, 0), coalesce(i.price, 0), greatest(0, coalesce(l.total::integer, i.quantity)), i.sku is not null
    from (select distinct on (barcode) * from public.inventory_cloud where tenant_id = p_tenant and location_id = p_location and barcode is not null and coalesce(is_active, true) order by barcode, updated_at desc) i
    left join (select * from public.ct_x_ledger(p_tenant, p_location) where has_baseline) l on l.barcode = i.barcode;
$$;

-- ---------------------------------------------------------------- the comparison, in one place
create or replace function public.ct_x_compare(p_tenant uuid, p_session uuid)
returns table (uid uuid, name text, vendor text, category text, barcode text, product_id bigint, pack_name text, pack_units integer, sort_index integer, write_in boolean, placeholder boolean,
               count integer, recount integer, counted integer, counted_at timestamptz, expected integer, unit_cost numeric, unit_price numeric, answer text, reason_code text, note text, superseded boolean)
language sql stable security definer set search_path = public as $$
  with newest as (select distinct on (e.item_uid, e.entry_type) e.item_uid, e.entry_type, e.counted_base_units as units, e.entered_at from public.count_entries e
                   where e.tenant_id = p_tenant and e.session_uid = p_session order by e.item_uid, e.entry_type, e.entered_at desc, e.uid desc),
  rows as (
    select i.*, s.snapshot_register, c.units as c_units, r.units as r_units, coalesce(r.units, c.units) as counted, case when r.units is not null then r.entered_at when c.units is not null then c.entered_at end as counted_at
      from public.count_session_items i join public.count_sessions s on s.tenant_id = i.tenant_id and s.uid = i.session_uid
      left join newest c on c.item_uid = i.uid and c.entry_type = 'count' left join newest r on r.item_uid = i.uid and r.entry_type = 'recount'
     where i.tenant_id = p_tenant and i.session_uid = p_session)
  select x.uid, x.item_name, x.vendor, x.category, x.barcode, x.product_id, x.pack_name, x.pack_units, x.sort_index, x.write_in, x.placeholder, x.c_units, x.r_units,
         coalesce(v.counted, x.counted), x.counted_at,
         case when v.uid is not null then v.expected when x.counted_at is not null then x.expected_base_units_at_snapshot + coalesce((
           -- moved after the snapshot and before the count, plus older changes that another register had not reported at snapshot time
           select sum(m.delta) from public.stock_movements_cloud m where m.tenant_id = p_tenant and m.location_id = x.location_id and m.movement_uid <> x.uid and m.created_at <= x.counted_at
              and (m.barcode = x.barcode or (x.barcode is null and m.barcode is null and m.product_id = x.product_id and m.register_id = x.snapshot_register))
              and (m.created_at > x.snapshot_at or (m.updated_at > x.snapshot_at and m.register_id is distinct from x.snapshot_register))), 0)::integer end,
         x.unit_cost_snapshot, x.unit_price_snapshot, case when a.uid is not null then 'yes' else v.answer end, coalesce(a.reason_code, v.reason_code), v.note,
         exists (select 1 from public.count_adjustments n where n.tenant_id = p_tenant and n.location_id = x.location_id and n.session_uid is not null and n.barcode = x.barcode and n.uid <> x.uid and n.counted_at >= x.counted_at)
    from rows x left join public.count_adjustments a on a.tenant_id = p_tenant and a.uid = x.uid
    left join lateral (select * from public.count_reviews w where w.tenant_id = p_tenant and w.session_uid = p_session and w.item_uid = x.uid order by (w.answer = 'yes') desc, w.answered_at limit 1) v on true;
$$;
-- A submitted count is done when nothing is left to answer.
create or replace function public.ct_x_finish(p_tenant uuid, p_session uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.ct_x_compare(p_tenant, p_session) r where r.counted is not null and r.counted <> r.expected and r.answer is null and not r.superseded) then
    update public.count_sessions set status = 'completed', register_id = 'staff-app',
           approved_by = case when exists (select 1 from public.count_reviews v where v.tenant_id = p_tenant and v.session_uid = p_session) then public.ta_uid() end,
           approved_by_name = case when exists (select 1 from public.count_reviews v where v.tenant_id = p_tenant and v.session_uid = p_session) then coalesce(public.ta_employee_name(p_tenant, public.ta_uid()), 'Owner') end,
           approved_at = now()
     where tenant_id = p_tenant and uid = p_session and status = 'review';
  end if;
end;
$$;
create or replace function public.ct_x_source()
returns text language sql stable as $$ select case auth.jwt() ->> 'kind' when 'staff' then 'staff_app' else 'portal' end $$;
create or replace function public.ct_x_open(p_session uuid)
returns public.count_sessions language plpgsql security definer set search_path = public as $$
declare s public.count_sessions;
begin
  select * into s from public.count_sessions where tenant_id = public.ta_tenant() and uid = p_session for update;
  if s.uid is null then raise exception 'count_not_found'; end if;
  return s;
end;
$$;

-- ---------------------------------------------------------------- what the screens call
create or replace function public.ct_sessions(p_location uuid default null, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); v boolean;
begin
  if not (public.ta_can('run_inventory_count') or public.ta_can('view_variance') or public.ta_can('view_shrink')) then raise exception 'forbidden' using errcode = '42501'; end if;
  v := public.ta_can('view_variance');
  return coalesce((select jsonb_agg(jsonb_build_object('uid', s.uid, 'location_id', s.location_id, 'category', s.category_name, 'status', s.status, 'generated_by_name', s.generated_by_name, 'generated_at', s.generated_at,
      'approved_by_name', s.approved_by_name, 'approved_at', s.approved_at, 'total', (select count(*) from public.count_session_items i where i.tenant_id = t and i.session_uid = s.uid),
      'counted', (select count(distinct e.item_uid) from public.count_entries e where e.tenant_id = t and e.session_uid = s.uid))
      || case when v and s.status = 'completed' then (select jsonb_build_object('off', count(*) filter (where r.counted <> r.expected), 'net_units', coalesce(sum(r.counted - r.expected), 0), 'net_cost', round(coalesce(sum((r.counted - r.expected) * r.unit_cost), 0), 2))
           from public.ct_x_compare(t, s.uid) r where r.counted is not null) else '{}'::jsonb end order by s.generated_at desc)
    from (select * from public.count_sessions where tenant_id = t and (p_location is null or location_id = p_location) order by (status in ('generated', 'counting', 'review')) desc, generated_at desc limit least(p_limit, 200)) s), '[]'::jsonb);
end;
$$;
create or replace function public.ct_session(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); s public.count_sessions;
begin
  if not (public.ta_can('run_inventory_count') or public.ta_can('view_variance') or public.ta_can('approve_count')) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from public.count_sessions where tenant_id = t and uid = p_session;
  if s.uid is null then raise exception 'count_not_found'; end if;
  return jsonb_build_object('uid', s.uid, 'location_id', s.location_id, 'category', s.category_name, 'status', s.status, 'generated_by_name', s.generated_by_name, 'generated_at', s.generated_at, 'approved_by_name', s.approved_by_name, 'approved_at', s.approved_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('uid', r.uid, 'name', r.name, 'vendor', r.vendor, 'barcode', r.barcode, 'pack_name', r.pack_name, 'pack_units', r.pack_units, 'sort_index', r.sort_index, 'write_in', r.write_in, 'placeholder', r.placeholder,
      'count', r.count, 'recount', r.recount, 'codes', to_jsonb(array_remove(array[r.barcode], null) || array(select k.barcode from public.product_packs k where k.tenant_id = t and k.product_barcode = r.barcode and k.is_active and k.barcode is not null))) order by r.sort_index) from public.ct_x_compare(t, s.uid) r), '[]'::jsonb));
end;
$$;
create or replace function public.ct_generate(p_session uuid, p_location uuid, p_category text, p_options jsonb default '{"which":"all"}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); w text := coalesce(p_options ->> 'which', 'all'); d integer := greatest(1, coalesce((p_options ->> 'days')::integer, 30)); n integer := least(500, greatest(1, coalesce((p_options ->> 'sample')::integer, 20))); made integer; at timestamptz := clock_timestamp();
begin
  perform public.ta_require('run_inventory_count');
  if exists (select 1 from public.count_sessions where tenant_id = t and uid = p_session) then return public.ct_session(p_session); end if;
  if w not in ('all', 'in_stock', 'not_counted', 'random') then raise exception 'options_invalid'; end if;
  if not exists (select 1 from public.locations where id = p_location and tenant_id = t) then raise exception 'location_required'; end if;
  insert into public.count_sessions (uid, tenant_id, location_id, register_id, category_uid, category_name, options, generated_by, generated_by_name, generated_at, snapshot_taken_at, snapshot_register)
  values (p_session, t, p_location, 'staff-app', (select c.uid from public.categories_cloud c where c.tenant_id = t and lower(c.name) = lower(trim(p_category)) limit 1), trim(p_category),
          jsonb_build_object('which', w) || case w when 'not_counted' then jsonb_build_object('days', d) when 'random' then jsonb_build_object('sample', n) else '{}'::jsonb end, public.ta_uid(), coalesce(public.ta_employee_name(t, public.ta_uid()), 'Owner'), at, at, null);
  insert into public.count_session_items (uid, tenant_id, location_id, register_id, session_uid, product_id, barcode, item_name, category, vendor, pack_name, pack_units, sort_index, expected_base_units_at_snapshot, unit_cost_snapshot, unit_price_snapshot, snapshot_at)
  select gen_random_uuid(), t, p_location, 'staff-app', p_session, x.product_id, x.barcode, x.name, x.category, nullif(trim(x.vendor), ''), k.name, k.units_per_pack,
         row_number() over (order by nullif(trim(x.vendor), '') is null, lower(trim(x.vendor)), lower(trim(x.name)), x.barcode), x.on_hand, x.cost, x.price, at
    from (select s.* from public.ct_x_stock(t, p_location) s
           where lower(trim(coalesce(s.category, ''))) = lower(trim(p_category)) and not s.has_variants and (w <> 'in_stock' or s.on_hand > 0)
             and (w <> 'not_counted' or not exists (select 1 from public.count_session_items i join public.count_entries e on e.tenant_id = i.tenant_id and e.item_uid = i.uid
                    where i.tenant_id = t and i.location_id = p_location and i.barcode = s.barcode and e.counted_base_units is not null and e.entered_at >= now() - make_interval(days => d)))
           order by case when w = 'random' then random() end limit case when w = 'random' then n end) x
    left join lateral (select p.name, p.units_per_pack from public.product_packs p where p.tenant_id = t and p.product_barcode = x.barcode and p.is_active order by p.is_default_receiving desc, p.sort_order, p.units_per_pack limit 1) k on true;
  get diagnostics made = row_count;
  if made = 0 then raise exception 'no_items'; end if;
  return public.ct_session(p_session) || jsonb_build_object('left_out', coalesce((select jsonb_agg(s.name order by lower(s.name)) from public.ct_x_stock(t, p_location) s where s.has_variants and lower(trim(coalesce(s.category, ''))) = lower(trim(p_category))), '[]'::jsonb));
end;
$$;
create or replace function public.ct_entry(p_session uuid, p_entries jsonb, p_device text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); s public.count_sessions; e jsonb; n integer; u numeric;
begin
  perform public.ta_require('run_inventory_count');
  s := public.ct_x_open(p_session);
  for e in select * from jsonb_array_elements(p_entries) loop
    continue when exists (select 1 from public.count_entries where tenant_id = t and uid = (e ->> 'uid')::uuid);          -- sent twice
    if s.status in ('completed', 'cancelled') then raise exception 'count_closed'; end if;
    -- after submitting, only a recount of an item that is still open
    if s.status = 'review' and (e ->> 'type' <> 'recount' or exists (select 1 from public.count_reviews where tenant_id = t and session_uid = p_session and item_uid = (e ->> 'item')::uuid)) then raise exception 'count_submitted'; end if;
    if not exists (select 1 from public.count_session_items where tenant_id = t and session_uid = p_session and uid = (e ->> 'item')::uuid) then raise exception 'item_not_found'; end if;
    u := (e ->> 'units')::numeric;
    if u is not null and (u <> trunc(u) or u < 0 or u > 10000000) then raise exception 'units_invalid'; end if;
    insert into public.count_entries (uid, tenant_id, location_id, register_id, session_uid, item_uid, entry_type, counted_base_units, entered_by, entered_by_name, entered_at, device_id, source)
    values ((e ->> 'uid')::uuid, t, s.location_id, 'staff-app', p_session, (e ->> 'item')::uuid, e ->> 'type', u::integer, public.ta_uid(), coalesce(public.ta_employee_name(t, public.ta_uid()), 'Owner'),
            greatest(s.snapshot_taken_at, least(now(), coalesce((e ->> 'at')::timestamptz, now()))), left(p_device, 80), public.ct_x_source());
  end loop;
  if s.status = 'generated' then update public.count_sessions set status = 'counting', register_id = 'staff-app' where tenant_id = t and uid = p_session; end if;
  if s.status = 'review' then perform public.ct_x_finish(t, p_session); end if;
  select count(distinct item_uid) into n from public.count_entries where tenant_id = t and session_uid = p_session;
  return jsonb_build_object('counted', n);
end;
$$;
-- A line written in by hand: an item from the catalog, or a new name kept as a placeholder to finish later.
create or replace function public.ct_add_item(p_session uuid, p_item uuid, p_barcode text default null, p_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); s public.count_sessions; x record; n integer; at timestamptz := clock_timestamp(); b text := nullif(trim(p_barcode), '');
begin
  perform public.ta_require('run_inventory_count');
  s := public.ct_x_open(p_session);
  if exists (select 1 from public.count_session_items where tenant_id = t and uid = p_item) then return public.ct_session(p_session); end if;
  if s.status not in ('generated', 'counting') then raise exception 'count_submitted'; end if;
  if b is not null and exists (select 1 from public.count_session_items where tenant_id = t and session_uid = p_session and barcode = b) then raise exception 'already_on_sheet'; end if;
  select coalesce(max(sort_index), 0) + 1 into n from public.count_session_items where tenant_id = t and session_uid = p_session;
  select q.*, k.name as pack_name, k.units_per_pack into x from public.ct_x_stock(t, s.location_id) q
    left join lateral (select p.name, p.units_per_pack from public.product_packs p where p.tenant_id = t and p.product_barcode = q.barcode and p.is_active order by p.is_default_receiving desc, p.sort_order, p.units_per_pack limit 1) k on true where q.barcode = b;
  if x.barcode is null and coalesce(trim(p_name), '') = '' then raise exception 'name_required'; end if;
  insert into public.count_session_items (uid, tenant_id, location_id, register_id, session_uid, product_id, barcode, item_name, category, vendor, pack_name, pack_units, sort_index, expected_base_units_at_snapshot, unit_cost_snapshot, unit_price_snapshot, snapshot_at, write_in, placeholder)
  values (p_item, t, s.location_id, 'staff-app', p_session, x.product_id, coalesce(b, 'COUNT-' || upper(left(replace(p_item::text, '-', ''), 10))), coalesce(x.name, left(trim(p_name), 120)), coalesce(x.category, s.category_name), nullif(trim(x.vendor), ''), x.pack_name, x.units_per_pack, n,
          coalesce(x.on_hand, 0), coalesce(x.cost, 0), coalesce(x.price, 0), at, true, x.barcode is null);
  return public.ct_session(p_session);
end;
$$;
create or replace function public.ct_submit(p_session uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); s public.count_sessions;
begin
  perform public.ta_require('run_inventory_count');
  s := public.ct_x_open(p_session);
  if s.status = 'cancelled' then raise exception 'count_closed'; end if;
  if s.status in ('generated', 'counting') then
    if not exists (select 1 from public.ct_x_compare(t, p_session) r where r.counted is not null) then raise exception 'nothing_counted'; end if;
    update public.count_sessions set status = 'review', register_id = 'staff-app' where tenant_id = t and uid = p_session;
    perform public.ct_x_finish(t, p_session);
  end if;
  return jsonb_build_object('status', (select status from public.count_sessions where tenant_id = t and uid = p_session));
end;
$$;
create or replace function public.ct_cancel(p_session uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); s public.count_sessions;
begin
  perform public.ta_require('run_inventory_count');
  s := public.ct_x_open(p_session);
  if s.status = 'completed' or exists (select 1 from public.count_adjustments where tenant_id = t and session_uid = p_session) then raise exception 'count_closed'; end if;
  if s.status = 'review' then perform public.ta_require('approve_count'); end if;
  update public.count_sessions set status = 'cancelled', register_id = 'staff-app' where tenant_id = t and uid = p_session;
  return jsonb_build_object('status', 'cancelled');
end;
$$;
create or replace function public.ct_results(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); s public.count_sessions;
begin
  perform public.ta_require('view_variance');
  select * into s from public.count_sessions where tenant_id = t and uid = p_session;
  if s.uid is null then raise exception 'count_not_found'; end if;
  if s.status not in ('review', 'completed') then raise exception 'not_submitted'; end if;
  return jsonb_build_object('uid', s.uid, 'location_id', s.location_id, 'category', s.category_name, 'status', s.status, 'generated_by_name', s.generated_by_name, 'generated_at', s.generated_at, 'approved_by_name', s.approved_by_name, 'approved_at', s.approved_at,
    'not_counted', (select count(*) from public.ct_x_compare(t, s.uid) r where r.counted is null), 'reasons', (select c.reasons from public.count_settings c where c.tenant_id = t),
    'items', coalesce((select jsonb_agg(to_jsonb(r) - 'product_id' || jsonb_build_object('difference', r.counted - r.expected) order by r.sort_index) from public.ct_x_compare(t, s.uid) r where r.counted is not null), '[]'::jsonb));
end;
$$;
-- p_answers: [{uid, item, answer, reason, note, at}]. "Yes" sets stock to the counted number plus whatever moved since.
create or replace function public.ct_answer(p_session uuid, p_answers jsonb, p_device text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); s public.count_sessions; a jsonb; r record; who text := coalesce(public.ta_employee_name(t, public.ta_uid()), 'Owner'); d integer; n integer; reason text; applied integer := 0;
begin
  perform public.ta_require('approve_count');
  s := public.ct_x_open(p_session);
  if s.status not in ('review', 'completed') then raise exception '%', case when s.status = 'cancelled' then 'count_closed' else 'not_submitted' end; end if;
  for a in select * from jsonb_array_elements(p_answers) loop
    if a ->> 'answer' not in ('yes', 'no') then raise exception 'answer_invalid'; end if;
    select * into r from public.ct_x_compare(t, p_session) q where q.uid = (a ->> 'item')::uuid;
    if r.uid is null then raise exception 'item_not_found'; end if;
    d := r.counted - r.expected;
    continue when r.answer is not null or r.superseded or coalesce(d, 0) = 0;                                              -- answered already, or nothing to change
    reason := coalesce(nullif(left(trim(a ->> 'reason'), 40), ''), 'count_correction');
    insert into public.count_reviews (uid, tenant_id, location_id, register_id, session_uid, item_uid, answer, expected, counted, delta, reason_code, note, answered_by, answered_by_name, answered_at, device_id, source)
    values (coalesce((a ->> 'uid')::uuid, gen_random_uuid()), t, s.location_id, 'staff-app', p_session, r.uid, a ->> 'answer', r.expected, r.counted, d, reason, nullif(left(trim(a ->> 'note'), 300), ''), public.ta_uid(), who, least(now(), coalesce((a ->> 'at')::timestamptz, now())), left(p_device, 80), public.ct_x_source())
    on conflict do nothing;
    if a ->> 'answer' = 'yes' then
      insert into public.count_adjustments (uid, tenant_id, location_id, register_id, session_uid, product_id, barcode, item_name, category, vendor, delta_units, counted_units, counted_at, unit_cost, unit_price, reason_code, note, posted_at, posted_by, posted_by_name, source)
      values (r.uid, t, s.location_id, 'staff-app', p_session, r.product_id, r.barcode, r.name, r.category, r.vendor, d, r.counted, r.counted_at, r.unit_cost, r.unit_price, reason, nullif(left(trim(a ->> 'note'), 300), ''), now(), public.ta_uid(), who, public.ct_x_source())
      on conflict do nothing;
      get diagnostics n = row_count;
      if n = 1 then
        applied := applied + 1;
        insert into public.stock_movements_cloud (movement_uid, tenant_id, location_id, register_id, product_id, barcode, delta, reason, created_at)
        values (r.uid, t, s.location_id, 'staff-app', r.product_id, r.barcode, d, 'count', r.counted_at) on conflict do nothing;
        update public.inventory_cloud i set quantity = (select greatest(0, l.total) from public.ct_x_ledger(t, s.location_id) l where l.barcode = r.barcode)
         where i.tenant_id = t and i.location_id = s.location_id and i.barcode = r.barcode;
      end if;
    end if;
  end loop;
  if s.status = 'review' then perform public.ct_x_finish(t, p_session); end if;
  return jsonb_build_object('applied', applied, 'status', (select status from public.count_sessions where tenant_id = t and uid = p_session));
end;
$$;

-- ---------------------------------------------------------------- shrink
-- Rows only. summarizeShrink() in src/shared/counts.ts adds them up for every screen.
create or replace function public.ct_shrink(p_from date, p_to date, p_location uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.ta_tenant(); z text;
begin
  perform public.ta_require('view_shrink');
  if p_to - p_from > 740 or p_to < p_from then raise exception 'range_too_long'; end if;
  z := public.ta_timezone(t, p_location);
  return jsonb_build_object('timezone', z,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('at', a.posted_at, 'delta', a.delta_units, 'unit_cost', a.unit_cost, 'unit_price', a.unit_price, 'name', a.item_name, 'category', a.category, 'vendor', a.vendor, 'reason_code', a.reason_code, 'from_count', a.session_uid is not null) order by a.posted_at)
      from public.count_adjustments a where a.tenant_id = t and (p_location is null or a.location_id = p_location) and a.posted_at >= p_from::timestamp at time zone z and a.posted_at < p_to::timestamp at time zone z), '[]'::jsonb),
    'sales', coalesce((select jsonb_agg(jsonb_build_object('date', d.business_date, 'net', coalesce((d.payload -> 'totals' ->> 'net')::numeric, 0), 'by_category', coalesce(d.payload -> 'by_category', '[]'::jsonb)))
      from public.daily_sales_summary d where d.tenant_id = t and (p_location is null or d.location_id = p_location) and d.business_date >= p_from and d.business_date < p_to), '[]'::jsonb),
    'open_counts', (select count(*) from public.count_sessions s where s.tenant_id = t and (p_location is null or s.location_id = p_location) and s.status in ('generated', 'counting', 'review')),
    'flagged', coalesce((select jsonb_agg(jsonb_build_object('barcode', i.barcode, 'name', i.item_name) order by i.item_name) from (select distinct on (barcode) * from public.count_session_items where tenant_id = t and placeholder and (p_location is null or location_id = p_location) order by barcode, created_at desc) i
      where not exists (select 1 from public.inventory_cloud v where v.tenant_id = t and v.barcode = i.barcode and coalesce(v.price, 0) > 0)
        and exists (select 1 from public.count_sessions s where s.tenant_id = t and s.uid = i.session_uid and s.status <> 'cancelled')), '[]'::jsonb),
    'thresholds', coalesce((select c.thresholds from public.count_settings c where c.tenant_id = t), '{}'::jsonb), 'reasons', (select c.reasons from public.count_settings c where c.tenant_id = t));
end;
$$;
create or replace function public.ct_settings_save(p_thresholds jsonb default null, p_reasons jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
declare k text; v jsonb;
begin
  perform public.ta_require(null, 'owner');
  if p_thresholds is not null then
    for k, v in select * from jsonb_each(p_thresholds) loop
      if jsonb_typeof(v) <> 'number' or v::text::numeric <= 0 or v::text::numeric > 100 or char_length(k) > 120 then raise exception 'threshold_invalid'; end if;
    end loop;
  end if;
  if p_reasons is not null and (jsonb_typeof(p_reasons) <> 'array' or jsonb_array_length(p_reasons) > 40) then raise exception 'options_invalid'; end if;
  insert into public.count_settings (tenant_id, thresholds, reasons) values (public.ta_tenant(), coalesce(p_thresholds, '{}'), p_reasons)
  on conflict (tenant_id) do update set thresholds = coalesce(p_thresholds, count_settings.thresholds), reasons = coalesce(p_reasons, count_settings.reasons);
end;
$$;
-- One message per category and month, to everyone who may see shrink, when the category passes the owner's limit.
create or replace function public.ct_x_threshold()
returns trigger language plpgsql security definer set search_path = public as $$
declare c text := coalesce(nullif(trim(new.category), ''), 'Uncategorized'); lim numeric; z text; m date; lost numeric; sold numeric;
begin
  select coalesce((select v::text::numeric from jsonb_each(s.thresholds) e(k, v) where lower(k) = lower(c)), (s.thresholds ->> '*')::numeric) into lim from public.count_settings s where s.tenant_id = new.tenant_id;
  if lim is null then return null; end if;
  z := public.ta_timezone(new.tenant_id, null); m := date_trunc('month', now() at time zone z)::date;
  select -sum(a.delta_units * a.unit_cost) into lost from public.count_adjustments a where a.tenant_id = new.tenant_id and lower(coalesce(nullif(trim(a.category), ''), 'Uncategorized')) = lower(c) and a.posted_at >= m::timestamp at time zone z;
  select sum((x ->> 'revenue')::numeric) into sold from public.daily_sales_summary d, jsonb_array_elements(coalesce(d.payload -> 'by_category', '[]'::jsonb)) x where d.tenant_id = new.tenant_id and d.business_date >= m and lower(x ->> 'category') = lower(c);
  if coalesce(sold, 0) > 0 and lost / sold * 100 >= lim then
    perform public.ta_notify_role(new.tenant_id, 'view_shrink', 'stock', 'Shrink is over your limit', c || ': ' || round(lost / sold * 100, 1) || '% of sales this month. The limit is ' || trim_scale(lim) || '%.', '/shrink', 'shrink-' || lower(c) || '-' || to_char(m, 'YYYY-MM'));
  end if;
  return null;
end;
$$;
drop trigger if exists trg_ct_threshold on public.count_adjustments;
create trigger trg_ct_threshold after insert on public.count_adjustments for each row execute function public.ct_x_threshold();
select public.ta_lock_functions();
