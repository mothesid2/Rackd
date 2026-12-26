-- Minimal Supabase-like environment so the onboarding migrations and RLS tests can run against a
-- plain/embedded Postgres (scripts/run-sql-tests.js). NOT deployed to Supabase, which provides all of this.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists auth;
create schema if not exists extensions;
create schema if not exists storage;

create extension if not exists pgcrypto with schema extensions;

grant usage on schema public, auth, extensions, storage to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

create table if not exists auth.users (id uuid primary key, email text);

create or replace function auth.jwt() returns jsonb language sql stable as
$$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create or replace function auth.uid() returns uuid language sql stable as
$$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
create or replace function auth.role() returns text language sql stable as
$$ select auth.jwt() ->> 'role' $$;

create table if not exists storage.buckets (
  id text primary key, name text, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
grant select on storage.buckets, storage.objects to anon, authenticated, service_role;

-- tables the real migrations 001/012/015/031/044/049 create; only the columns 081-086 touch
create or replace function public.current_tenant_id() returns uuid language sql stable as
$$ select nullif(auth.jwt() ->> 'tenant_id', '')::uuid $$;

create table if not exists public.licenses (
  id uuid primary key default gen_random_uuid(),
  license_key text unique not null,
  tenant_id uuid not null,
  active boolean not null default true,
  tier text check (tier in ('core','standard','pro','enterprise')),
  features text[] not null default '{}',
  max_registers integer not null default 1,
  location_count integer not null default 1,
  name text,
  kind text not null default 'register'
);
create table if not exists public.locations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  name text not null default 'Store',
  is_storefront_enabled boolean not null default false,
  address text, zip text, phone text
);

-- ---- pieces of the existing POS/storefront schema that migrations 092+ depend on (real definitions: 001, 005, 015, 029, 031, 037, 066)
alter table public.locations add column if not exists timezone text not null default 'America/Chicago';

create or replace function public.set_updated_at() returns trigger language plpgsql as
$$ begin new.updated_at = now(); return new; end; $$;
create or replace function public.current_location_id() returns uuid language sql stable as
$$ select nullif(auth.jwt() ->> 'location_id', '')::uuid $$;
create or replace function public.block_mutation() returns trigger language plpgsql as
$$ begin raise exception 'permission_override_log is append-only; % is not allowed', tg_op; end; $$;

create table if not exists public.employees_cloud (
  uid uuid not null, tenant_id uuid not null, location_id uuid, username text, name text, role text,
  is_active boolean not null default true, primary key (tenant_id, uid));
create table if not exists public.employee_permissions_cloud (
  uid uuid not null, tenant_id uuid not null, location_id uuid, employee_uid uuid not null, permission_key text not null,
  is_granted boolean not null default false, updated_at timestamptz not null default now(), primary key (tenant_id, uid));
create table if not exists public.permission_override_log_cloud (
  uid uuid primary key, tenant_id uuid not null, location_id uuid, at timestamptz, acting_employee_uid uuid, acting_employee_name text,
  action_attempted text, required_permission text, authorizing_manager_uid uuid, authorizing_manager_name text,
  was_approved boolean not null default false, event_type text not null default 'override');
create trigger trg_override_log_immutable before update or delete on public.permission_override_log_cloud
  for each row execute function public.block_mutation();
create table if not exists public.inventory_cloud (
  id bigint generated always as identity, tenant_id uuid not null, location_id uuid, barcode text, name text, category text,
  price numeric(12,2), quantity integer not null default 0, updated_at timestamptz not null default now(), primary key (tenant_id, id));
alter table public.inventory_cloud add column if not exists register_id text, add column if not exists vendor text, add column if not exists cost numeric(12,2),
  add column if not exists cloud_id bigint, add column if not exists is_active boolean default true, add column if not exists reorder_point integer, add column if not exists product_id bigint, add column if not exists sku text,
  add column if not exists age_restricted boolean not null default false, add column if not exists adjustment_reason text, add column if not exists created_at timestamptz not null default now();
create or replace function public.is_manager() returns boolean language sql stable as
$$ select coalesce(auth.jwt() ->> 'kind', 'register') = 'manager' $$;
create table if not exists public.stock_movements_cloud (
  movement_uid uuid primary key, tenant_id uuid not null, location_id uuid, register_id text, product_id bigint, barcode text, sku text,
  delta integer not null, reason text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  cloud_id bigint generated always as identity);
create table if not exists public.categories_cloud (
  uid uuid not null, tenant_id uuid not null, name text not null, is_active boolean not null default true, register_id text, updated_at timestamptz not null default now(), primary key (tenant_id, uid));
create table if not exists public.transactions_cloud (
  id bigint not null, tenant_id uuid not null, location_id uuid, register_id text not null default '', cashier_id integer, cashier_name text, customer_id integer,
  subtotal numeric(12,2) not null default 0, tax_rate numeric(6,4) not null default 0, tax_amount numeric(12,2) not null default 0,
  discount_amount numeric(12,2) not null default 0, total numeric(12,2) not null default 0, payment_method text, payment_status text, tip_amount numeric(12,2),
  original_txn_id bigint, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  cloud_id bigint generated always as identity, primary key (tenant_id, register_id, id));
create table if not exists public.transaction_items_cloud (
  id bigint not null, tenant_id uuid not null, location_id uuid, register_id text not null default '', transaction_id bigint not null, product_id integer,
  variant_id integer, qty integer not null default 1, unit_price numeric(12,2) not null default 0, line_total numeric(12,2) not null default 0,
  description text, category text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  cloud_id bigint generated always as identity, primary key (tenant_id, register_id, id));
create table if not exists public.cash_drawer_sessions_cloud (
  id bigint not null, tenant_id uuid not null, location_id uuid, register_id text not null default '', employee_id integer, cashier_name text, event text not null,
  amount numeric(12,2) not null default 0, note text, opened_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, register_id, id));
create table if not exists public.z_reports_cloud (
  id bigint not null, tenant_id uuid not null, location_id uuid, register_id text not null, generated_at timestamptz not null, shift_opened_at timestamptz,
  created_at timestamptz not null default now(), primary key (tenant_id, register_id, id));
create table if not exists public.time_clock_cloud (
  uid uuid not null, tenant_id uuid not null, location_id uuid, register_id text, employee_uid uuid not null, employee_name text, clock_in timestamptz,
  clock_out timestamptz, deleted boolean not null default false, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  cloud_id bigint generated always as identity, primary key (tenant_id, uid));
do $$
declare t text; own text := '(tenant_id = public.current_tenant_id() and (public.is_manager() or location_id = public.current_location_id()))';
begin
  foreach t in array array['inventory_cloud', 'stock_movements_cloud', 'transactions_cloud', 'transaction_items_cloud', 'cash_drawer_sessions_cloud', 'z_reports_cloud', 'time_clock_cloud', 'employees_cloud', 'employee_permissions_cloud'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (%s) with check (%s)', t || '_own', t, own, own);
  end loop;
end $$;
create table if not exists public.storefront_customers (
  id uuid primary key, first_name text, last_name text, age_verified boolean not null default false, age_verified_at timestamptz);
create table if not exists public.storefront_products (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, location_id uuid not null, barcode text not null,
  is_visible boolean not null default false, override_price numeric(12,2), created_at timestamptz not null default now());
alter table public.locations add column if not exists email text;
alter table public.licenses add column if not exists contact_email text;
alter table public.storefront_customers add column if not exists email text;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
grant insert on storage.objects to authenticated;
