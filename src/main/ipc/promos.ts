import { ipcMain } from 'electron';
import { DateTime } from 'luxon';
import { getDb } from '../db/schema';
import { getCurrentSession } from './auth';
import { sendMarketingEmail, EMAIL_RE } from '../services/marketingEmail';
import { nowCT, getBusinessTZ } from '../utils/time';
import { assertWritable } from '../supabase/licenseCheck';
import { enqueueCustomer } from '../supabase/sync';

interface Customer {
  id: number; first_name: string; last_name: string; phone: string | null;
  email: string | null; dob: string | null; opt_in_email: number; loyalty_points: number;
}


function birthdayMMDD(dob: string | null): string | null {
  const m = (dob || '').match(/^(\d{2})\/(\d{2})\//);
  return m ? `${m[1]}${m[2]}` : null;
}

export function registerPromoHandlers(): void {
  
  ipcMain.handle('promos:birthdaysToday', async () => {
    try {
      if (getCurrentSession()?.role !== 'manager') return { success: false, error: 'Manager access required' };
      const db = getDb();
      const today = DateTime.now().setZone(getBusinessTZ());
      const mmdd = today.toFormat('MMdd');
      const datePattern = today.toFormat('MM/dd') + '/%';

      const rows = db.prepare(
        `SELECT id, first_name, last_name, phone, email, dob, opt_in_email, loyalty_points
         FROM customers WHERE dob LIKE ? ORDER BY last_name`
      ).all(datePattern) as Customer[];

      const list = rows.map(c => {
        const code = `BDAY-${c.id}-${mmdd}`;
        const existing = db.prepare('SELECT used, expires_at FROM promo_codes WHERE code = ?').get(code) as { used: number } | undefined;
        return {
          id: c.id, name: `${c.first_name} ${c.last_name}`, email: c.email,
          opt_in_email: c.opt_in_email, code, already_generated: !!existing,
        };
      });
      return { success: true, birthdays: list };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  
  ipcMain.handle('promos:runBirthdays', async () => {
    try {
      const w = assertWritable('email_send'); if (!w.ok) return { success: false, error: w.error };
      const session = getCurrentSession();
      if (session?.role !== 'manager') return { success: false, error: 'Manager access required' };
      const db = getDb();
      const today = DateTime.now().setZone(getBusinessTZ());
      const mmdd = today.toFormat('MMdd');
      const year = today.year;
      const datePattern = today.toFormat('MM/dd') + '/%';
      const expires = today.plus({ days: 7 }).toISODate();

      const birthdays = db.prepare(
        `SELECT id, first_name, last_name, phone, email, dob, opt_in_email, loyalty_points, lifetime_points, gold_member
         FROM customers WHERE dob LIKE ?`
      ).all(datePattern) as (Customer & { lifetime_points: number; gold_member: number })[];

      let generated = 0, sent = 0, bonuses = 0;
      const results: { name: string; code: string; sent: boolean; note: string }[] = [];

      for (const c of birthdays) {
        const code = `BDAY-${c.id}-${mmdd}`;
        const isGold = !!c.gold_member || c.lifetime_points >= 1500;
        const benefit = isGold
          ? { kind: 'free_category', value: 0, category: 'Vape' }   
          : { kind: 'discount_amount', value: 5, category: null };  
        const ins = db.prepare(
          `INSERT OR IGNORE INTO promo_codes (code, customer_id, kind, discount_pct, benefit_kind, benefit_value, benefit_category, expires_at)
           VALUES (?, ?, ?, 0, ?, ?, ?, ?)`
        ).run(code, c.id, isGold ? 'birthday_gold' : 'birthday', benefit.kind, benefit.value, benefit.category, expires);
        if (ins.changes > 0) generated++;

        
        const gotBonus = db.prepare(
          `SELECT 1 FROM loyalty_ledger WHERE customer_id = ? AND reason = 'birthday'
            AND substr(created_at, 1, 4) = ?`
        ).get(c.id, String(year));
        if (!gotBonus) {
          const newBal = (c.loyalty_points || 0) + 50;
          db.prepare(`INSERT INTO loyalty_ledger (customer_id, change, reason, balance_after) VALUES (?, 50, 'birthday', ?)`)
            .run(c.id, newBal);
          db.prepare(`UPDATE customers SET loyalty_points = loyalty_points + 50, lifetime_points = lifetime_points + 50, updated_at = ? WHERE id = ?`)
            .run(nowCT(), c.id);
          
          enqueueCustomer('update', c.id, db);
          bonuses++;
        }

        
        let didSend = false, note = '';
        const email = (c.email || '').trim().toLowerCase();
        if (!c.opt_in_email) note = 'not opted in to email';
        else if (!EMAIL_RE.test(email)) note = 'no email';
        else {
          const reward = isGold ? 'a FREE disposable on us' : '$5 off your next visit';
          const r = await sendMarketingEmail(db, {
            kind: 'birthday',
            subject: `Happy Birthday, ${c.first_name}! A gift from us`,
            message: `Happy Birthday, ${c.first_name}!\n\nEnjoy ${reward}. Show this code at the register within 7 days (valid until ${expires}):\n\n${code}\n\nSee you soon!`,
            recipients: [{ email, first_name: c.first_name }],
          });
          if (!r.success) note = r.error || 'send failed';
          else if (r.sent) { didSend = true; sent++; note = 'sent'; }
          else note = r.suppressed ? 'unsubscribed' : 'send failed';
        }
        results.push({ name: `${c.first_name} ${c.last_name}`, code, sent: didSend, note });
      }

      return { success: true, count: birthdays.length, generated, sent, bonuses, results };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  
  ipcMain.handle('promos:validate', async (_event, code: string) => {
    try {
      const db = getDb();
      const c = (code || '').trim().toUpperCase();
      if (!c) return { success: false, error: 'Enter a code' };
      const row = db.prepare(`
        SELECT p.*, cu.first_name, cu.last_name
        FROM promo_codes p LEFT JOIN customers cu ON cu.id = p.customer_id
        WHERE p.code = ?
      `).get(c) as {
        code: string; customer_id: number | null; discount_pct: number; used: number;
        benefit_kind: string | null; benefit_value: number | null; benefit_category: string | null;
        expires_at: string | null; first_name: string | null; last_name: string | null;
      } | undefined;

      if (!row) return { success: false, error: 'Code not found' };
      if (row.used) return { success: false, error: 'Code already redeemed' };
      if (row.expires_at && DateTime.now().setZone(getBusinessTZ()).toISODate()! > row.expires_at) {
        return { success: false, error: 'Code expired' };
      }
      
      const benefit = row.benefit_kind
        ? { kind: row.benefit_kind, value: row.benefit_value || 0, category: row.benefit_category }
        : { kind: 'discount_pct', value: row.discount_pct, category: null };
      return {
        success: true,
        promo: {
          code: row.code, benefit, customer_id: row.customer_id,
          customer_name: row.first_name ? `${row.first_name} ${row.last_name}` : null,
        },
      };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });
}
