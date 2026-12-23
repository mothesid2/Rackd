-- Location-wide receipts must show the cashier, not the register. The cloud only had the register-local
-- cashier_id, which cannot be resolved to a name from another register, so carry the name with the sale.
alter table public.transactions_cloud add column if not exists cashier_name text;

-- Backfill for sales already in the cloud: each register sends its own local id -> name map once.
create or replace function public.set_cashier_names(p_register text, p_map jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer := 0; k text; v text; c integer;
begin
  for k, v in select key, value from jsonb_each_text(p_map) loop
    update public.transactions_cloud t
       set cashier_name = v
     where t.tenant_id = public.current_tenant_id()
       and t.location_id = public.current_location_id()
       and t.register_id = p_register
       and t.cashier_id = k::integer
       and t.cashier_name is null;
    get diagnostics c = row_count;
    n := n + c;
  end loop;
  return n;
end;
$$;
revoke execute on function public.set_cashier_names(text, jsonb) from public, anon;
grant execute on function public.set_cashier_names(text, jsonb) to authenticated;
