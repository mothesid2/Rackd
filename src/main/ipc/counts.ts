import { ipcMain } from 'electron';
import { getDb } from '../db/schema';
import { getCurrentSession } from './auth';
import { getEmployee, permissionsForUser, requirePermission, type PermissionKey } from '../permissions';
import { assertWritable } from '../supabase/licenseCheck';
import { getLocationId } from '../supabase/sync';
import { getBusinessTZ } from '../utils/time';
import * as C from '../counts';

type Args = Record<string, never>;
/** One entry point with the names of the cloud functions, so the counts panel runs unchanged on the register and in the portals. */
export function registerCountHandlers(): void {
  ipcMain.handle('counts:rpc', (_e, name: string, args: Args = {} as Args) => {
    try {
      const db = getDb(), session = getCurrentSession(), me = session?.userId ? getEmployee(db, session.userId) : null;
      if (!me) return { success: false, error: 'forbidden' };
      const holds = permissionsForUser(db, me.id), can = (...k: PermissionKey[]) => k.some((x) => holds[x]?.granted);
      const need = (ok: boolean) => { if (!ok) throw new Error('forbidden'); };
      const writes = (k: PermissionKey) => {
        const p = requirePermission(k, { action: k }, db); if (!p.ok) throw new Error(p.needsReauth ? p.error : 'forbidden');
        const w = assertWritable('inventory_edit'); if (!w.ok) throw new Error(w.error);
      };
      const run = (): unknown => {
        const a = args as unknown as { p_session: string; p_limit?: number } & Parameters<typeof C.generateCount>[2] & Parameters<typeof C.enterCounts>[2] & Parameters<typeof C.addToCount>[1] & Parameters<typeof C.answerCount>[2] & Parameters<typeof C.shrinkRows>[1];
        switch (name) {
          case 'ta_me': return { uid: me.uid, name: me.name, role: me.role === 'admin' ? 'owner' : me.role === 'manager' ? 'manager' : 'employee', timezone: getBusinessTZ(), permissions: Object.fromEntries(Object.entries(holds).map(([k, v]) => [k, v.granted])), locations: [{ id: getLocationId(db), name: 'This store' }] };
          case 'ta_categories': need(can('run_inventory_count', 'view_shrink')); return (db.prepare("SELECT DISTINCT trim(category) AS c FROM products WHERE trim(COALESCE(category, '')) <> '' ORDER BY c COLLATE NOCASE").all() as { c: string }[]).map((r) => r.c);
          case 'ta_inventory': {                                   // item search for write-ins: names and barcodes only
            need(can('run_inventory_count')); const q = `%${String((a as unknown as { p_search?: string }).p_search ?? '').trim().replace(/[\\%_]/g, '\\$&')}%`;
            return db.prepare("SELECT barcode, name FROM products WHERE barcode IS NOT NULL AND barcode <> '' AND (name LIKE ? ESCAPE '\\' OR barcode LIKE ? ESCAPE '\\') ORDER BY name COLLATE NOCASE LIMIT 6").all(q, q);
          }
          case 'ct_sessions': need(can('run_inventory_count', 'view_variance', 'view_shrink')); return C.countSessions(db, a, can('view_variance'));
          case 'ct_session': need(can('run_inventory_count', 'view_variance', 'approve_count')); return C.countSession(db, a.p_session);
          case 'ct_generate': writes('run_inventory_count'); return C.generateCount(db, me, a);
          case 'ct_entry': writes('run_inventory_count'); return C.enterCounts(db, me, a);
          case 'ct_add_item': writes('run_inventory_count'); return C.addToCount(db, a);
          case 'ct_submit': writes('run_inventory_count'); return C.submitCount(db, a.p_session);
          case 'ct_cancel': writes('run_inventory_count'); if (C.countSession(db, a.p_session).status === 'review') writes('approve_count'); return C.cancelCount(db, a.p_session);
          case 'ct_results': need(can('view_variance')); return C.countResults(db, a.p_session);
          case 'ct_answer': writes('approve_count'); return C.answerCount(db, me, a);
          case 'ct_shrink': need(can('view_shrink')); return C.shrinkRows(db, a);
          default: throw new Error('unknown_function');
        }
      };
      return { success: true, data: db.transaction(run)() };
    } catch (err) { return { success: false, error: String((err as Error)?.message || err) }; }
  });
}
