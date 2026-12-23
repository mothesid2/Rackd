-- Email marketing: customer email opt-in, suppression list (unsubscribes), send log.
-- Marketing email goes through the email-blast edge function (Resend). Consent is verified server-side
-- from customers_cloud.opt_in_email; every send is filtered against email_unsubscribes.

alter table public.customers_cloud
  add column if not exists opt_in_email boolean not null default false,
  add column if not exists email_consent_at timestamptz;

-- Suppression list. Service-role only (no policies): written by the unsubscribe function, read by the sender.
create table if not exists public.email_unsubscribes (
  tenant_id  uuid        not null,
  email      text        not null,          -- lower-cased
  source     text        not null default 'link',
  created_at timestamptz not null default now(),
  primary key (tenant_id, email)
);
alter table public.email_unsubscribes enable row level security;

-- Audit log of blasts. Service-role only.
create table if not exists public.email_blast_log (
  id              bigint generated always as identity primary key,
  tenant_id       uuid        not null,
  kind            text        not null,      -- blast | birthday | nudge | test
  subject         text        not null,
  requested_count integer     not null default 0,
  sent_count      integer     not null default 0,
  suppressed_count integer    not null default 0,
  failed_count    integer     not null default 0,
  created_at      timestamptz not null default now()
);
alter table public.email_blast_log enable row level security;
create index if not exists idx_email_blast_log_tenant on public.email_blast_log (tenant_id, created_at desc);

-- Unsubscribe also clears the opt-in on the customer record so every register's copy flips to "opted out" on next sync.
create or replace function public.apply_email_unsubscribe(p_tenant uuid, p_email text, p_source text default 'link')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.email_unsubscribes (tenant_id, email, source)
  values (p_tenant, lower(trim(p_email)), p_source)
  on conflict (tenant_id, email) do nothing;

  update public.customers_cloud
     set opt_in_email = false
   where tenant_id = p_tenant and lower(trim(email)) = lower(trim(p_email)) and opt_in_email;
end;
$$;
revoke all on function public.apply_email_unsubscribe(uuid, text, text) from public, anon, authenticated;

-- Which of these addresses belong to an opted-in customer of the caller's tenant (case-insensitive).
create or replace function public.email_optins(p_emails text[])
returns table (email text)
language sql
stable
security definer
set search_path = public
as $$
  select distinct lower(trim(c.email))
    from public.customers_cloud c
   where c.tenant_id = public.current_tenant_id()
     and c.opt_in_email
     and lower(trim(c.email)) = any (select lower(trim(x)) from unnest(p_emails) x);
$$;
revoke all on function public.email_optins(text[]) from public, anon;
grant execute on function public.email_optins(text[]) to authenticated;
