// Runs the onboarding/hardware migrations (081+) and their RLS tests against an embedded Postgres
// (PGlite) with a minimal Supabase-like stub, so no database or Docker is needed.
//   npm run test:sql
// It does NOT touch any real Supabase project.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'supabase');
const order = [
  'tests/_local_stubs.sql',
  'migrations/081_platform_admin_audit_config.sql',
  'migrations/082_onboarding_tables.sql',
  'migrations/083_onboarding_storage.sql',
  'migrations/084_hardware_store.sql',
  'migrations/085_onboarding_functions.sql',
  'migrations/086_provisioning_permits.sql',
  'migrations/087_hardware_seed.sql',
  'migrations/088_agreement_ensure.sql',
  'migrations/089_hardware_orders_rpc.sql',
  'migrations/090_hardware_payments.sql',
  'migrations/091_admin_console.sql',
  'migrations/092_storefront_manager_core.sql',
  'migrations/093_storefront_reservations.sql',
  'migrations/094_storefront_backfill.sql',
  'migrations/095_storefront_outbox_worker.sql',
  'migrations/096_storefront_manager_reads.sql',
  'migrations/097_storefront_item_bulk.sql',
  'migrations/098_push_subscriptions.sql',
  // up, down, up: proves 103 reverses cleanly and that everything after it runs on the reapplied version
  'migrations/103_product_packs.sql',
  'down/103_down.sql',
  'migrations/103_product_packs.sql',
  'migrations/104_team_identity_time_pay.sql',
  'migrations/105_team_schedule_feed_alerts.sql',
  'down/105_down.sql',
  'down/104_down.sql',
  'migrations/104_team_identity_time_pay.sql',
  'migrations/105_team_schedule_feed_alerts.sql',
  'migrations/106_counts_shrink.sql',
  'down/106_down.sql',
  'migrations/106_counts_shrink.sql',
];

// Each group runs on its own copy of the migrated database, so one group's data or caught errors never reach another.
const groups = [
  ['tests/onboarding_rls_tests.sql'],
  ['tests/push_tests.sql'],
  ['tests/storefront_manager_tests.sql'],
  ['tests/packs_tests.sql'],
  ['tests/team_tests.sql'],
  ['tests/counts_tests.sql'],
  ['seed/staff_demo.sql', 'seed/staff_demo.sql'],                    // twice: running it again must work
  // demo seed: create, verify, remove, verify
  ['seed/onboarding_demo.sql', 'tests/seed_demo_check.sql', 'seed/onboarding_demo_cleanup.sql', 'tests/seed_demo_cleaned_check.sql'],
];

// The data contract between the cloud, the register, both portals and the staff app. src/shared/contract.ts is written from the
// migrated database with `npm run contract`; any other difference fails here, so a change has to be made on purpose.
const TABLES = ['time_clock_cloud', 'time_breaks', 'time_entry_edits', 'daily_sales_summary', 'role_permissions', 'staff_settings', 'employee_permissions_cloud', 'product_packs', 'inventory_cloud', 'stock_movements_cloud'];
async function contract(db) {
  const fns = (await db.query(`select p.proname as name, coalesce(p.proargnames[1:p.pronargs], '{}') as args from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'ta\\_%' or p.proname like 'ct\\_%') and has_function_privilege('authenticated', p.oid, 'execute') order by 1`)).rows;
  const cols = (await db.query(`select table_name as t, array_agg(column_name::text order by column_name) as c from information_schema.columns where table_schema = 'public' and (table_name = any ($1) or table_name like 'count\\_%') group by 1 order by 1`, [TABLES])).rows;
  const line = (k, v) => `  ${k}: [${v.map((x) => `'${x}'`).join(', ')}],\n`;
  const text = '// Written by `npm run contract` from the cloud migrations. Do not edit. `npm run test:sql` fails when it is out of date.\n'
    + `export const FUNCTIONS = {\n${fns.map((f) => line(f.name, f.args)).join('')}} as const;\nexport const TABLES = {\n${cols.map((x) => line(x.t, x.c)).join('')}} as const;\n`;
  const file = path.join(__dirname, '..', 'src/shared/contract.ts');
  if (process.argv.includes('--write-contract')) { fs.writeFileSync(file, text); console.log('wrote src/shared/contract.ts'); process.exit(0); }
  const keys = (await db.query('select key, label, manager_default, sensitive, managers_only from public.ta_permission_keys()')).rows;
  const { TEAM_PERMISSIONS } = await import('../src/shared/permissions.ts');
  const same = JSON.stringify(keys) === JSON.stringify(TEAM_PERMISSIONS.map(({ key, label, manager_default, sensitive, managers_only }) => ({ key, label, manager_default, sensitive, managers_only })));
  const current = fs.existsSync(file) && fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') === text;
  if (!same) console.error('FAIL permissions: src/shared/permissions.ts and ta_permission_keys() differ');
  if (!current) console.error('FAIL contract: the cloud functions or tables changed. Check the register and the staff app, then run `npm run contract`.');
  if (same && current) console.log('ok   contract and permission list');
  return same && current;
}

(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');
  let failed = false;
  const run = async (db, f) => {
    const t = Date.now();
    try {
      const res = await db.exec(fs.readFileSync(path.join(root, f), 'utf8').replace("'CHANGE-ME', false", "'demo password', false"));
      const last = res[res.length - 1];
      const msg = last && last.rows && last.rows[0] && last.rows[0].result;
      console.log('ok  ', f, msg ? `=> ${msg}` : '', `${Date.now() - t} ms`);
      return true;
    } catch (e) {
      failed = true;
      console.error('FAIL', f, '\n    ', e.message, e.where ? `\n     ${String(e.where).split('\n')[0]}` : '');
      return false;
    }
  };
  const base = new PGlite({ extensions: { pgcrypto } });
  for (const f of order) if (!(await run(base, f))) process.exit(1);
  if (!(await contract(base))) failed = true;
  const image = await base.dumpDataDir('none');
  await base.close();
  const only = process.argv[2];
  for (const g of groups) {
    if (only && !only.startsWith('--') && !g.some((f) => f.includes(only))) continue;
    const db = new PGlite({ extensions: { pgcrypto }, loadDataDir: image });
    for (const f of g) if (!(await run(db, f))) break;
    await db.close();
  }
  process.exit(failed ? 1 : 0);
})();
