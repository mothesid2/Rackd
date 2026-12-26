import { ipcMain } from 'electron';
import { getDb } from '../db/schema';
import { getCurrentSession } from './auth';
import { assertWritable } from '../supabase/licenseCheck';
import { businessDayBounds } from '../utils/time';
import { costTrend, importPacksCsv, packHistoryCount, receivingByPack, salesByPack, savePacks, type PackInput } from '../packs';
import type { QtyBreak } from '../../shared/packs';

export function isManagerSession(): boolean {
  const role = getCurrentSession()?.role;
  return role === 'manager' || role === 'admin';
}

function managed<T extends object>(fn: () => T): ({ success: true } & T) | { success: false; error: string } {
  if (!isManagerSession()) return { success: false, error: 'Manager access required' };
  try { return { success: true, ...fn() }; } catch (err) { return { success: false, error: String((err as Error)?.message || err) }; }
}

export function registerPackHandlers(): void {
  ipcMain.handle('packs:save', (_e, productId: number, packs: PackInput[], breaks?: QtyBreak[]) => {
    const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
    return managed(() => ({ packs: savePacks(getDb(), productId, packs, breaks) }));
  });
  ipcMain.handle('packs:history', (_e, uid: string) => managed(() => ({ count: packHistoryCount(getDb(), uid) })));
  ipcMain.handle('packs:importCSV', (_e, text: string) => {
    const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
    return managed(() => importPacksCsv(getDb(), text));
  });
  ipcMain.handle('packs:reports', (_e, args: { start: string; end: string }) => managed(() => {
    const db = getDb();
    return {
      sales: salesByPack(db, businessDayBounds(args.start, db).start, businessDayBounds(args.end, db).end),
      receiving: receivingByPack(db, args.start, args.end),
    };
  }));
  ipcMain.handle('packs:costTrend', (_e, productId: number) => managed(() => ({ rows: costTrend(getDb(), productId) })));
}
