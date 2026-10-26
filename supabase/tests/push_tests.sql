-- Web Push subscriptions: RLS across tenants/employees/customers, and the server-side target lookup. Rolls back.
begin;

create or replace function pg_temp.become(p_role text, p_claims jsonb) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', coalesce(p_claims::text, ''), true);
  if p_role <> 'postgres' then execute format('set local role %I', p_role); end if;
end $$;
create or replace function pg_temp.ck(p_kind text, p_tenant uuid, p_emp uuid default null) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'kind', p_kind, 'tenant_id', p_tenant, 'employee_uid', p_emp));
$$;
create or replace function pg_temp.count_of(p_sql text) returns bigint language plpgsql as $$ declare n bigint; begin execute p_sql into n; return n; end $$;
create or replace function pg_temp.denied(p_sql text, p_label text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when insufficient_privilege or check_violation then return; end;
  raise exception 'FAIL %: expected the write to be refused', p_label;
end $$;

do $$
declare
  t1 uuid := '11111111-1111-1111-1111-111111111111'; t2 uuid := '22222222-2222-2222-2222-222222222222';
  loc1 uuid := 'aaaaaaaa-0000-0000-0000-0000000000f1'; loc2 uuid := 'aaaaaaaa-0000-0000-0000-0000000000f2';
  mgr uuid := 'e0000000-0000-0000-0000-0000000000b1'; mgr_b uuid := 'e0000000-0000-0000-0000-0000000000b2';
  other uuid := 'e0000000-0000-0000-0000-0000000000b3'; gone uuid := 'e0000000-0000-0000-0000-0000000000b4';
  cust uuid := 'c1000000-0000-0000-0000-0000000000f1'; cust2 uuid := 'c1000000-0000-0000-0000-0000000000f2';
  res uuid := 'd0000000-0000-0000-0000-0000000000f1';
  ep text := 'https://push.example.test/send/';
begin
  insert into public.locations (id, tenant_id, name) values (loc1, t1, 'Push A'), (loc2, t1, 'Push B');
  insert into public.employees_cloud (uid, tenant_id, username, name, role, is_active) values
    (mgr, t1, 'pm1', 'Push Mgr', 'manager', true), (mgr_b, t1, 'pm2', 'Push Mgr B', 'manager', true),
    (other, t2, 'pm3', 'Other Tenant', 'manager', true), (gone, t1, 'pm4', 'Deactivated', 'manager', false);
  insert into public.storefront_customers (id, first_name, last_name, age_verified, age_verified_at) values
    (cust, 'Cora', 'C', true, now()), (cust2, 'Dan', 'D', true, now());
  insert into public.reservations (id, code, tenant_id, location_id, customer_id, customer_name, status, payment_mode, age_verified_at_booking, hold_expires_at)
    values (res, 'PUSH0001', t1, loc1, cust, 'Cora C.', 'new', 'pay_at_pickup', now(), now() + interval '1 hour');

  -- staff subscribes for themselves
  perform pg_temp.become('authenticated', pg_temp.ck('manager', t1, mgr));
  insert into public.push_subscriptions (tenant_id, user_id, audience, endpoint, p256dh, auth)
    values (t1, mgr::text, 'staff', ep || 'mgr-a', repeat('p', 40), repeat('a', 20));
  -- ... but not on behalf of a colleague or another tenant
  perform pg_temp.denied(format($f$insert into public.push_subscriptions (tenant_id, user_id, audience, endpoint, p256dh, auth) values (%L, %L, 'staff', %L, %L, %L)$f$, t1, mgr_b, ep || 'x1', repeat('p', 40), repeat('a', 20)), 'subscribe as colleague');
  perform pg_temp.denied(format($f$insert into public.push_subscriptions (tenant_id, user_id, audience, endpoint, p256dh, auth) values (%L, %L, 'staff', %L, %L, %L)$f$, t2, mgr::text, ep || 'x2', repeat('p', 40), repeat('a', 20)), 'subscribe into other tenant');
  perform pg_temp.denied(format($f$insert into public.push_subscriptions (tenant_id, user_id, audience, endpoint, p256dh, auth) values (%L, %L, 'customer', %L, %L, %L)$f$, t1, mgr::text, ep || 'x3', repeat('p', 40), repeat('a', 20)), 'staff posing as customer');

  -- a cashier-grade token cannot register for order pushes (no sf_can); a non-https endpoint violates the check
  perform pg_temp.become('authenticated', pg_temp.ck('register', t1, mgr));
  perform pg_temp.denied(format($f$insert into public.push_subscriptions (tenant_id, user_id, audience, endpoint, p256dh, auth) values (%L, %L, 'staff', %L, %L, %L)$f$, t1, mgr::text, ep || 'x4', repeat('p', 40), repeat('a', 20)), 'register token');
  perform pg_temp.become('authenticated', pg_temp.ck('manager', t1, mgr));
  perform pg_temp.denied(format($f$insert into public.push_subscriptions (tenant_id, user_id, audience, endpoint, p256dh, auth) values (%L, %L, 'staff', 'http://insecure.test/aaaaaaaaaaaaaaaaaaaaaa', %L, %L)$f$, t1, mgr::text, repeat('p', 40), repeat('a', 20)), 'http endpoint');

  -- colleague and other tenant can neither see nor delete it
  perform pg_temp.become('authenticated', pg_temp.ck('manager', t1, mgr_b));
  if pg_temp.count_of('select count(*) from public.push_subscriptions') <> 0 then raise exception 'FAIL: colleague sees a subscription'; end if;
  delete from public.push_subscriptions;
  perform pg_temp.become('authenticated', pg_temp.ck('manager', t2, other));
  if pg_temp.count_of('select count(*) from public.push_subscriptions') <> 0 then raise exception 'FAIL: other tenant sees a subscription'; end if;

  -- customer subscribes for themselves only
  perform pg_temp.become('authenticated', jsonb_build_object('role', 'authenticated', 'sub', cust));
  insert into public.push_subscriptions (user_id, audience, endpoint, p256dh, auth) values (cust::text, 'customer', ep || 'cust-a', repeat('p', 40), repeat('a', 20));
  perform pg_temp.denied(format($f$insert into public.push_subscriptions (user_id, audience, endpoint, p256dh, auth) values (%L, 'customer', %L, %L, %L)$f$, cust2::text, ep || 'x5', repeat('p', 40), repeat('a', 20)), 'customer for someone else');
  perform pg_temp.denied(format($f$insert into public.push_subscriptions (tenant_id, user_id, audience, endpoint, p256dh, auth) values (%L, %L, 'customer', %L, %L, %L)$f$, t1, cust::text, ep || 'x6', repeat('p', 40), repeat('a', 20)), 'customer row with a tenant');
  perform pg_temp.become('authenticated', jsonb_build_object('role', 'authenticated', 'sub', cust2));
  if pg_temp.count_of('select count(*) from public.push_subscriptions') <> 0 then raise exception 'FAIL: another customer sees a subscription'; end if;

  -- anon sees and writes nothing
  perform pg_temp.become('anon', null);
  if pg_temp.count_of('select count(*) from public.push_subscriptions') <> 0 then raise exception 'FAIL: anon sees subscriptions'; end if;

  -- server lookup: only service role; staff targets honour tenant, location, active employees
  perform pg_temp.become('postgres', null);
  insert into public.push_subscriptions (tenant_id, user_id, location_id, audience, endpoint, p256dh, auth) values
    (t1, mgr_b::text, loc2, 'staff', ep || 'mgr-b-other-loc', repeat('p', 40), repeat('a', 20)),
    (t1, gone::text, null, 'staff', ep || 'deactivated', repeat('p', 40), repeat('a', 20)),
    (t2, other::text, null, 'staff', ep || 'other-tenant', repeat('p', 40), repeat('a', 20));
  insert into public.push_subscriptions (user_id, audience, endpoint, p256dh, auth) values (cust2::text, 'customer', ep || 'cust-b', repeat('p', 40), repeat('a', 20));
  if pg_temp.count_of(format($f$select count(*) from public.sf_push_targets(%L, 'staff')$f$, res)) <> 1 then
    raise exception 'FAIL: staff targets must be only the active, same-tenant, location-matching subscription (got %)', pg_temp.count_of(format($f$select count(*) from public.sf_push_targets(%L, 'staff')$f$, res));
  end if;
  if pg_temp.count_of(format($f$select count(*) from public.sf_push_targets(%L, 'customer')$f$, res)) <> 1 then raise exception 'FAIL: customer target is the reservation customer only'; end if;

  perform pg_temp.become('authenticated', pg_temp.ck('manager', t1, mgr));
  perform pg_temp.denied(format($f$select * from public.sf_push_targets(%L, 'staff')$f$, res), 'targets are not callable by clients');

  -- pruning and removal
  perform pg_temp.become('postgres', null);
  update public.push_subscriptions set last_seen = now() - interval '120 days' where endpoint like '%deactivated';
  if public.sf_push_prune() <> 1 then raise exception 'FAIL: prune removes only stale subscriptions'; end if;
  if public.sf_push_remove(array(select id from public.push_subscriptions where endpoint like '%other-tenant')) <> 1 then raise exception 'FAIL: remove'; end if;
end $$;

rollback;
