// Named team permissions. The same list lives in the cloud as ta_permission_keys(); `npm run test:sql` fails if they differ.
export interface TeamPermission { key: string; label: string; manager_default: boolean; sensitive: boolean; managers_only: boolean }
const p = (key: string, label: string, manager_default: boolean, sensitive: boolean, managers_only: boolean): TeamPermission => ({ key, label, manager_default, sensitive, managers_only });
/** sensitive: only an owner can hand it out. managers_only: an employee can never hold it. */
export const TEAM_PERMISSIONS: TeamPermission[] = [
  p('view_pay_rates', 'See pay rates and worker type', false, true, true),
  p('edit_pay_rates', 'Change pay rates', false, true, true),
  p('view_tax_documents', 'See tax documents', false, true, true),
  p('view_costs', 'See item costs', false, true, false),
  p('clock_others', 'Clock other people in and out', true, false, false),
  p('edit_time_entries', 'Edit time entries', true, false, true),
  p('view_inventory', 'See inventory and stock alerts', true, false, false),
  p('view_sales_audit', 'See the sales audit', true, false, false),
  p('post_to_feed', 'Post announcements and pin posts', true, false, false),
  p('manage_schedule', 'Build the schedule', true, false, false),
  p('approve_shift_trades', 'Approve shift trades', true, false, false),
  p('run_inventory_count', 'Enter inventory counts', true, false, true),
  p('approve_count', 'Update inventory from a count', true, false, true),
  p('view_variance', 'See count results', true, false, true),
  p('view_shrink', 'See the shrink counter', true, false, true),
];
/** One person's answer wins, then their role's, then the default. Owners hold everything. */
export function resolvePermission(key: string, role: 'owner' | 'manager' | 'employee' | null, own: boolean | null | undefined, byRole: boolean | null | undefined): boolean {
  if (!role) return false;
  if (role === 'owner') return true;
  const k = TEAM_PERMISSIONS.find((x) => x.key === key);
  if (!k || (k.managers_only && role !== 'manager')) return false;
  return own ?? byRole ?? (role === 'manager' && k.manager_default);
}
