-- Reverses 104. Run 105 and 106 down first. Time entries themselves are kept; breaks, edit reasons, pay, invites and app sign-ins are dropped.
drop trigger if exists trg_ta_time_guard on public.time_clock_cloud;
drop trigger if exists trg_ta_guard_employee on public.employees_cloud;
drop trigger if exists trg_ta_guard_permission on public.employee_permissions_cloud;
drop view if exists public.time_entries;
drop table if exists public.staff_accounts, public.staff_invites, public.staff_tokens, public.employee_pay, public.role_permissions, public.time_breaks, public.time_entry_edits, public.time_clock_events;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'ta\_%' or p.proname in ('staff_accept_invite', 'staff_use_token')) loop
    execute format('drop function if exists %s cascade', f.sig);
  end loop;
end $$;
drop table if exists public.staff_settings;
alter table public.employee_permissions_cloud drop column if exists cleared;
alter table public.time_clock_cloud drop column if exists source, drop column if exists device_id, drop column if exists notes, drop column if exists flags, drop column if exists edited_at;
drop index if exists public.idx_time_clock_cloud_emp;
alter table public.locations drop column if exists lat, drop column if exists lng;
