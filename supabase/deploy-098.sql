-- 098: Web Push subscriptions for shop staff and (opt-in) customers. Additive; reverse with supabase/down/098_down.sql.
--
-- staff rows   : written by a signed-in manager token (sf_can orders.manage), one row per device, bound to the employee.
-- customer rows: written by a signed-in customer (auth.uid()), used only for the optional "Ready for pickup" push.
-- Sending is done by the server with the service role (sf_push_targets); clients can never read someone else's endpoint.

create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid,                                   -- null for customer rows (customers are not tenant bound)
  user_id     text not null,                          -- employee uid (staff) or auth.uid() (customer)
  location_id uuid,                                   -- staff: null = every location they can see
  audience    text not null check (audience in ('staff', 'customer')),
  endpoint    text not null unique check (length(endpoint) between 20 and 2048 and endpoint like 'https://%'),
  p256dh      text not null check (length(p256dh) between 20 and 200),
  auth        text not null check (length(auth) between 10 and 100),
  user_agent  text check (length(user_agent) <= 300),
  created_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  constraint push_tenant_for_staff check (audience <> 'staff' or tenant_id is not null)
);
create index if not exists idx_push_staff on public.push_subscriptions (tenant_id, location_id) where audience = 'staff';
create index if not exists idx_push_customer on public.push_subscriptions (user_id) where audience = 'customer';

alter table public.push_subscriptions enable row level security;

drop policy if exists push_staff_all on public.push_subscriptions;
create policy push_staff_all on public.push_subscriptions for all to authenticated
  using (audience = 'staff' and tenant_id = public.current_tenant_id() and user_id = public.sf_employee_uid()::text and public.sf_can('storefront.orders.manage'))
  with check (audience = 'staff' and tenant_id = public.current_tenant_id() and user_id = public.sf_employee_uid()::text and public.sf_can('storefront.orders.manage'));

drop policy if exists push_customer_all on public.push_subscriptions;
create policy push_customer_all on public.push_subscriptions for all to authenticated
  using (audience = 'customer' and auth.uid() is not null and user_id = auth.uid()::text)
  with check (audience = 'customer' and auth.uid() is not null and user_id = auth.uid()::text and tenant_id is null);

grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- Who should hear about this reservation? Staff: active employees with a subscription for the reservation's tenant
-- (location-less or matching location). Customer: the customer's own subscriptions, only for the 'ready' kind.
create or replace function public.sf_push_targets(p_reservation uuid, p_audience text)
returns table (id uuid, endpoint text, p256dh text, auth text)
language sql stable security definer set search_path = public as $$
  select s.id, s.endpoint, s.p256dh, s.auth
    from public.push_subscriptions s
    join public.reservations r on r.id = p_reservation
   where (p_audience = 'staff' and s.audience = 'staff' and s.tenant_id = r.tenant_id
          and (s.location_id is null or s.location_id = r.location_id)
          and exists (select 1 from public.employees_cloud e where e.tenant_id = r.tenant_id and e.uid::text = s.user_id and e.is_active is not false))
      or (p_audience = 'customer' and s.audience = 'customer' and s.user_id = r.customer_id::text);
$$;

create or replace function public.sf_push_remove(p_ids uuid[])
returns integer language sql security definer set search_path = public as $$
  with d as (delete from public.push_subscriptions where id = any(p_ids) returning 1) select count(*)::integer from d;
$$;

create or replace function public.sf_push_touch(p_ids uuid[])
returns void language sql security definer set search_path = public as $$
  update public.push_subscriptions set last_seen = now() where id = any(p_ids);
$$;

-- Drops subscriptions nobody has used for 90 days (the server also removes any endpoint that answers 404/410).
create or replace function public.sf_push_prune()
returns integer language sql security definer set search_path = public as $$
  with d as (delete from public.push_subscriptions where last_seen < now() - interval '90 days' returning 1) select count(*)::integer from d;
$$;

revoke all on function public.sf_push_targets(uuid, text), public.sf_push_remove(uuid[]), public.sf_push_touch(uuid[]), public.sf_push_prune() from public, anon, authenticated;
grant execute on function public.sf_push_targets(uuid, text), public.sf_push_remove(uuid[]), public.sf_push_touch(uuid[]), public.sf_push_prune() to service_role;

-- The outbox payload now carries the reservation id so the worker can look up push targets. Same signature, one extra key.
create or replace function public.sf_outbox_claim(p_limit integer default 20)
returns table (id bigint, kind text, audience text, payload jsonb)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with c as (
    select o.id from public.storefront_outbox o
     where o.sent_at is null and o.attempts < 5
     order by o.id limit greatest(1, least(p_limit, 100)) for update skip locked),
  u as (
    update public.storefront_outbox o set attempts = o.attempts + 1 from c where o.id = c.id returning o.*)
  select u.id, u.kind, u.audience,
         jsonb_build_object(
           'reservation_id', u.reservation_id,
           'reservation', public.sf_reservation_json(u.reservation_id),
           'location_name', l.name,
           'pickup_instructions', s.pickup_instructions,
           'notify_email', coalesce(s.notify_email, true),
           'customer_email', sc.email,
           'shop_email', coalesce(nullif(trim(l.email), ''), (select nullif(trim(x.contact_email), '') from public.licenses x where x.tenant_id = u.tenant_id and x.kind = 'business' limit 1)))
    from u
    join public.locations l on l.id = u.location_id
    left join public.storefront_settings s on s.location_id = u.location_id
    left join public.storefront_customers sc on sc.id = (select r.customer_id from public.reservations r where r.id = u.reservation_id);
end;
$$;
revoke all on function public.sf_outbox_claim(integer) from public, anon, authenticated;
grant execute on function public.sf_outbox_claim(integer) to service_role;
