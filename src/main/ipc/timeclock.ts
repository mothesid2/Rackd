import { ipcMain } from 'electron';
import { randomUUID } from 'crypto';
import type Database from 'better-sqlite3';
import { DateTime } from 'luxon';
import { getDb } from '../db/schema';
import { getCurrentSession } from './auth';
import { getBusinessTZ, nowCT } from '../utils/time';
import { getMachineId } from '../supabase/tokenManager';
import { enqueueTimeBreak, enqueueTimeClock, enqueueTimeEdit } from '../supabase/sync';
import { requirePermission, getEmployee, userHasPermission, verifyPinForUser } from '../permissions';
import type { EmployeeRef } from '../permissions';

interface EntryRow { uid: string; employee_uid: string; employee_name: string | null; clock_in: string; clock_out: string | null; source: string | null; notes: string | null; flags: string; edited_at: string | null }
interface BreakRow { uid: string; entry_uid: string; start_at: string; end_at: string | null }
export interface TimeEdit { uid?: string; employee_uid?: string; clock_in?: string; clock_out?: string | null; breaks?: { start: string; end: string }[]; reason?: string; delete?: boolean }

/** Team settings from the Owner Console, as last synced. */
export function staffSettings(db: Database.Database): { require_pin_at_pos: boolean; forgotten_after_hours: number } {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'staff_settings'").get() as { value: string } | undefined;
  const s = row ? JSON.parse(row.value) : {};
  return { require_pin_at_pos: !!s.require_pin_at_pos, forgotten_after_hours: Number(s.forgotten_after_hours) || 14 };
}
const openEntry = (db: Database.Database, uid: string) =>
  db.prepare('SELECT * FROM time_clock WHERE employee_uid = ? AND clock_out IS NULL ORDER BY clock_in DESC LIMIT 1').get(uid) as EntryRow | undefined;
const openBreak = (db: Database.Database, entryUid: string) =>
  db.prepare('SELECT * FROM time_breaks WHERE entry_uid = ? AND end_at IS NULL ORDER BY start_at DESC LIMIT 1').get(entryUid) as BreakRow | undefined;

function endBreak(db: Database.Database, b: BreakRow, at: string): void {
  db.prepare('UPDATE time_breaks SET end_at = ?, updated_at = ? WHERE uid = ?').run(at, at, b.uid);
  enqueueTimeBreak(b.uid, db);
}
export function punch(db: Database.Database, target: { uid: string; name: string }): 'in' | 'out' {
  return db.transaction(() => {
    const open = openEntry(db, target.uid), at = nowCT();
    if (open) {
      const b = openBreak(db, open.uid);
      if (b) endBreak(db, b, at);
      db.prepare('UPDATE time_clock SET clock_out = ?, updated_at = ? WHERE uid = ?').run(at, at, open.uid);
      enqueueTimeClock('update', open.uid, db);
      return 'out' as const;
    }
    const uid = randomUUID();
    db.prepare("INSERT INTO time_clock (uid, employee_uid, employee_name, clock_in, register_id, source) VALUES (?, ?, ?, ?, ?, 'pos')").run(uid, target.uid, target.name, at, getMachineId(db));
    enqueueTimeClock('insert', uid, db);
    return 'in' as const;
  })();
}
export function toggleBreak(db: Database.Database, target: { uid: string }): 'break_start' | 'break_end' {
  return db.transaction(() => {
    const open = openEntry(db, target.uid), at = nowCT();
    if (!open) throw new Error('Not clocked in');
    const b = openBreak(db, open.uid);
    if (b) { endBreak(db, b, at); return 'break_end' as const; }
    const uid = randomUUID();
    db.prepare('INSERT INTO time_breaks (uid, entry_uid, start_at, updated_at) VALUES (?, ?, ?, ?)').run(uid, open.uid, at, at);
    enqueueTimeBreak(uid, db);
    return 'break_start' as const;
  })();
}

function entryView(db: Database.Database, e: EntryRow, forgottenHours: number) {
  const flags = JSON.parse(e.flags || '[]') as string[];
  if (!e.clock_out && Date.now() - Date.parse(e.clock_in) > forgottenHours * 3_600_000) flags.push('forgotten');
  return {
    uid: e.uid, employee_uid: e.employee_uid, employee_name: e.employee_name, clock_in: e.clock_in, clock_out: e.clock_out, source: e.source || 'pos', notes: e.notes, flags,
    edited: !!e.edited_at || !!db.prepare('SELECT 1 FROM time_entry_edits WHERE entry_uid = ?').get(e.uid),
    breaks: (db.prepare('SELECT start_at, end_at FROM time_breaks WHERE entry_uid = ? ORDER BY start_at').all(e.uid) as BreakRow[]).map((b) => ({ start: b.start_at, end: b.end_at })),
  };
}

/** Adds, changes or removes an entry on a manager's behalf. Always with a reason, always with an audit row. */
export function editEntry(db: Database.Database, editor: EmployeeRef, x: TimeEdit): string {
  const reason = String(x.reason || '').trim();
  if (reason.length < 3) throw new Error('Enter a reason for this change.');
  return db.transaction(() => {
    const old = x.uid ? (db.prepare('SELECT * FROM time_clock WHERE uid = ?').get(x.uid) as EntryRow | undefined) : undefined;
    if (x.uid && !old) throw new Error('That entry no longer exists.');
    const employeeUid = old?.employee_uid || x.employee_uid || '';
    const person = db.prepare('SELECT uid, name, username FROM users WHERE uid = ?').get(employeeUid) as { uid: string; name: string | null; username: string } | undefined;
    if (!person && !old) throw new Error('Choose an employee.');
    if (employeeUid === editor.uid && editor.role !== 'admin') throw new Error('Someone else has to change your own time.');
    const uid = old?.uid || randomUUID(), at = nowCT();
    const oldBreaks = db.prepare('SELECT * FROM time_breaks WHERE entry_uid = ? ORDER BY start_at').all(uid) as BreakRow[];
    let next: Record<string, unknown> = { deleted: true };
    if (x.delete) {
      if (!old) throw new Error('That entry no longer exists.');
      enqueueTimeClock('update', uid, db, true);
      db.prepare('DELETE FROM time_clock WHERE uid = ?').run(uid);
      db.prepare('DELETE FROM time_breaks WHERE entry_uid = ?').run(uid);
    } else {
      const t = (v: string | null | undefined) => (v ? Date.parse(v) : NaN);
      const from = t(x.clock_in), to = x.clock_out ? t(x.clock_out) : null;
      if (Number.isNaN(from) || Number.isNaN(to as number)) throw new Error('Enter a valid time.');
      if (to != null && to <= from) throw new Error('Clock out has to be after clock in.');
      if (Math.max(from, to ?? 0) > Date.now() + 60_000) throw new Error('That time is in the future.');
      const others = db.prepare('SELECT clock_in, clock_out FROM time_clock WHERE employee_uid = ? AND uid <> ?').all(employeeUid, uid) as EntryRow[];
      if (others.some((o) => from < (o.clock_out ? t(o.clock_out) : Infinity) && t(o.clock_in) < (to ?? Infinity))) throw new Error('This overlaps another entry.');
      const breaks = x.breaks ?? oldBreaks.map((b) => ({ start: b.start_at, end: b.end_at as string }));
      for (const b of breaks) if (!(t(b.start) >= from) || (b.end && (t(b.end) < t(b.start) || t(b.end) > (to ?? Date.now())))) throw new Error('Breaks have to be inside the entry.');
      const iso = (ms: number) => DateTime.fromMillis(ms).setZone(getBusinessTZ()).toISO() as string;
      const inAt = iso(from), outAt = to == null ? null : iso(to);
      if (old) db.prepare('UPDATE time_clock SET clock_in = ?, clock_out = ?, edited_at = ?, updated_at = ? WHERE uid = ?').run(inAt, outAt, at, at, uid);
      else db.prepare("INSERT INTO time_clock (uid, employee_uid, employee_name, clock_in, clock_out, register_id, source, edited_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'manager_edit', ?, ?)")
        .run(uid, employeeUid, person!.name || person!.username, inAt, outAt, getMachineId(db), at, at);
      enqueueTimeClock(old ? 'update' : 'insert', uid, db);
      if (x.breaks) {
        for (const b of oldBreaks) { enqueueTimeBreak(b.uid, db, true); db.prepare('DELETE FROM time_breaks WHERE uid = ?').run(b.uid); }
        for (const b of x.breaks) {
          const id = randomUUID();
          db.prepare('INSERT INTO time_breaks (uid, entry_uid, start_at, end_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, uid, iso(t(b.start)), b.end ? iso(t(b.end)) : null, at);
          enqueueTimeBreak(id, db);
        }
      }
      next = { clock_in: inAt, clock_out: outAt, breaks };
    }
    const editUid = randomUUID();
    db.prepare('INSERT INTO time_entry_edits (uid, entry_uid, employee_uid, edited_by, edited_by_name, edited_at, old_value, new_value, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(editUid, uid, employeeUid, editor.uid, editor.name, at,
        old ? JSON.stringify({ clock_in: old.clock_in, clock_out: old.clock_out, breaks: oldBreaks.map((b) => ({ start: b.start_at, end: b.end_at })) }) : null, JSON.stringify(next), reason);
    enqueueTimeEdit(editUid, db);
    return uid;
  })();
}

export function registerTimeClockHandlers(): void {
  const fail = (err: unknown) => ({ success: false, error: String((err as Error)?.message || err) });
  const signedIn = (db: Database.Database) => { const s = getCurrentSession(); return s?.userId ? getEmployee(db, s.userId) : null; };

  ipcMain.handle('timeclock:status', () => {
    const db = getDb(), me = signedIn(db), s = staffSettings(db);
    const emps = db.prepare('SELECT uid, name, username, role FROM users WHERE is_active = 1 ORDER BY role DESC, name').all() as { uid: string; name: string | null; username: string; role: string }[];
    return {
      success: true, meUid: me?.uid || null, timezone: getBusinessTZ(), requirePin: s.require_pin_at_pos,
      canClockOthers: !!me && userHasPermission(db, me.id, 'clock_others').granted,
      canEdit: !!me && userHasPermission(db, me.id, 'edit_time_entries').granted,
      employees: emps.map((e) => {
        const o = openEntry(db, e.uid), b = o && openBreak(db, o.uid);
        return { uid: e.uid, name: e.name || e.username, role: e.role, clocked_in: !!o, since: o?.clock_in || null, break_since: b?.start_at || null, forgotten: !!o && entryView(db, o, s.forgotten_after_hours).flags.includes('forgotten') };
      }),
    };
  });

  // Yourself, or someone else with permission or a manager's PIN.
  const act = <T extends string>(run: (db: Database.Database, t: { uid: string; name: string }) => T) => (_e: unknown, employeeUid?: string, override?: string, pin?: string) => {
    try {
      const db = getDb(), me = signedIn(db);
      const targetUid = employeeUid || me?.uid;
      if (!me || !targetUid) return { success: false, error: 'Not signed in' };
      if (targetUid !== me.uid) {
        const perm = requirePermission('clock_others', { override, action: 'clock_others' }, db);
        if (!perm.ok) return { success: false, error: perm.error, needsOverride: perm.needsOverride };
      } else if (staffSettings(db).require_pin_at_pos) {
        if (!pin) return { success: false, needsPin: true, error: 'Enter your PIN' };
        const v = verifyPinForUser(db, me.id, pin);
        if (!v.ok) return { success: false, needsPin: true, error: v.error };
      }
      const u = db.prepare('SELECT uid, name, username FROM users WHERE uid = ? AND is_active = 1').get(targetUid) as { uid: string; name: string | null; username: string } | undefined;
      if (!u) return { success: false, error: 'Employee not found' };
      const name = u.name || u.username;
      return { success: true, action: run(db, { uid: u.uid, name }), employee: name };
    } catch (err) { return fail(err); }
  };
  ipcMain.handle('timeclock:punch', act(punch));
  ipcMain.handle('timeclock:break', act(toggleBreak));

  // From the sign-in screen: name and PIN, no register session. Without an action it only says where the person stands.
  ipcMain.handle('timeclock:quick', (_e, userId: number, pin: string, action?: string) => {
    try {
      const db = getDb(), v = verifyPinForUser(db, Number(userId), String(pin || ''));
      if (!v.ok || !v.employee) return { success: false, error: v.error };
      const target = { uid: v.employee.uid, name: v.employee.name };
      const before = openEntry(db, target.uid);
      if ((action === 'in' && before) || (action === 'out' && !before)) return { success: false, error: before ? 'Already clocked in' : 'Not clocked in' };
      const done = action === 'in' || action === 'out' ? punch(db, target) : action === 'break' ? toggleBreak(db, target) : null;
      const open = openEntry(db, target.uid);
      return { success: true, employee: target.name, action: done, clocked_in: !!open, since: open?.clock_in || null, on_break: !!(open && openBreak(db, open.uid)) };
    } catch (err) { return fail(err); }
  });

  ipcMain.handle('timeclock:entries', (_e, from: string, to: string, employeeUid?: string) => {
    try {
      const db = getDb(), me = signedIn(db);
      if (!me) return { success: false, error: 'Not signed in' };
      const all = employeeUid === 'all', uid = employeeUid || me.uid;
      if ((all || uid !== me.uid) && !userHasPermission(db, me.id, 'edit_time_entries').granted) return { success: false, error: 'You can only see your own time.' };
      const { forgotten_after_hours } = staffSettings(db), a = Date.parse(from), b = Date.parse(to);
      const rows = (db.prepare(`SELECT * FROM time_clock ${all ? '' : 'WHERE employee_uid = ?'} ORDER BY clock_in DESC`).all(...(all ? [] : [uid])) as EntryRow[])
        .filter((e) => Date.parse(e.clock_in) < b && (e.clock_out ? Date.parse(e.clock_out) : Date.now()) >= a);
      return { success: true, timezone: getBusinessTZ(), entries: rows.map((e) => entryView(db, e, forgotten_after_hours)) };
    } catch (err) { return fail(err); }
  });

  ipcMain.handle('timeclock:edit', (_e, edit: TimeEdit) => {
    try {
      const db = getDb(), me = signedIn(db);
      if (!me) return { success: false, error: 'Not signed in' };
      const perm = requirePermission('edit_time_entries', { action: 'edit_time_entries' }, db);
      if (!perm.ok) return { success: false, error: perm.needsOverride ? 'Only a manager can change time entries.' : perm.error };
      return { success: true, uid: editEntry(db, me, edit || {}) };
    } catch (err) { return fail(err); }
  });
}
