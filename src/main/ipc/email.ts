import { ipcMain } from 'electron';
import { getDb } from '../db/schema';
import { getCurrentSession } from './auth';
import { assertWritable } from '../supabase/licenseCheck';
import { EMAIL_RE, sendMarketingEmail, type EmailRecipient } from '../services/marketingEmail';

type Filter = { all_opted_in?: boolean; purchased_within_days?: number };

function audience(filter: Filter): { recipients: EmailRecipient[]; optedInNoEmail: number } {
  const db = getDb();
  let sql = `SELECT first_name, email FROM customers WHERE opt_in_email = 1 AND email IS NOT NULL AND trim(email) <> ''`;
  const days = Number(filter?.purchased_within_days);
  if (days > 0) {
    sql += ` AND id IN (SELECT DISTINCT customer_id FROM transactions
               WHERE created_at >= datetime('now', '-${Math.floor(days)} days') AND customer_id IS NOT NULL)`;
  }
  const rows = db.prepare(sql).all() as { first_name: string; email: string }[];
  const seen = new Set<string>();
  const recipients: EmailRecipient[] = [];
  for (const r of rows) {
    const e = r.email.trim().toLowerCase();
    if (!EMAIL_RE.test(e) || seen.has(e)) continue;
    seen.add(e); recipients.push({ email: e, first_name: r.first_name });
  }
  const optedInNoEmail = (db.prepare(`SELECT COUNT(*) n FROM customers WHERE opt_in_email = 1 AND (email IS NULL OR trim(email) = '')`).get() as { n: number }).n;
  return { recipients, optedInNoEmail };
}

function managerOnly(): string | null {
  return getCurrentSession()?.role === 'manager' ? null : 'Manager access required';
}

export function registerEmailHandlers(): void {
  ipcMain.handle('email:audience', async (_e, filter: Filter) => {
    try {
      const err = managerOnly(); if (err) return { success: false, error: err };
      const db = getDb();
      const a = audience(filter || {});
      const eligibleNoConsent = (db.prepare(`SELECT COUNT(*) n FROM customers WHERE opt_in_email = 0 AND email IS NOT NULL AND trim(email) <> ''`).get() as { n: number }).n;
      return { success: true, count: a.recipients.length, notOptedIn: eligibleNoConsent };
    } catch (e) { return { success: false, error: String(e) }; }
  });

  ipcMain.handle('email:blast', async (_e, args: { subject: string; message: string; filter: Filter }) => {
    try {
      const w = assertWritable('email_send'); if (!w.ok) return { success: false, error: w.error };
      const err = managerOnly(); if (err) return { success: false, error: err };
      const subject = String(args?.subject || '').trim(), message = String(args?.message || '').trim();
      if (!subject || !message) return { success: false, error: 'Enter a subject and a message.' };
      const { recipients } = audience(args.filter || {});
      if (!recipients.length) return { success: false, error: 'No opted-in customers with an email address match.' };
      return await sendMarketingEmail(getDb(), { kind: 'blast', subject, message, recipients });
    } catch (e) { return { success: false, error: String(e) }; }
  });

  ipcMain.handle('email:test', async (_e, args: { subject: string; message: string; to: string }) => {
    try {
      const err = managerOnly(); if (err) return { success: false, error: err };
      const to = String(args?.to || '').trim();
      if (!EMAIL_RE.test(to)) return { success: false, error: 'Enter a valid email address for the test.' };
      if (!String(args.subject || '').trim() || !String(args.message || '').trim()) return { success: false, error: 'Enter a subject and a message.' };
      return await sendMarketingEmail(getDb(), { kind: 'test', subject: args.subject, message: args.message, testTo: to });
    } catch (e) { return { success: false, error: String(e) }; }
  });
}
