import type Database from 'better-sqlite3';
import { getSupabase } from '../supabase/client';

export type EmailKind = 'blast' | 'birthday' | 'nudge' | 'test';
export interface EmailRecipient { email: string; first_name?: string; vars?: Record<string, string> }
export interface EmailResult { success: boolean; sent?: number; suppressed?: number; failed?: number; requested?: number; error?: string }

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Store identity printed in every marketing email footer (required by CAN-SPAM and Resend's policy). */
export function businessIdentity(db: Database.Database): { name: string; address: string } {
  const c = db.prepare('SELECT store_name, address FROM receipt_config LIMIT 1').get() as { store_name?: string; address?: string } | undefined;
  return { name: String(c?.store_name || '').trim(), address: String(c?.address || '').trim() };
}

/**
 * Sends through the email-blast edge function. The API key lives only on the server; the server re-checks each
 * recipient's opt-in and the unsubscribe list, so a stale local copy can never email someone who opted out.
 */
export async function sendMarketingEmail(
  db: Database.Database,
  args: { kind: EmailKind; subject: string; message: string; recipients?: EmailRecipient[]; testTo?: string },
): Promise<EmailResult> {
  const sb = getSupabase();
  if (!sb) return { success: false, error: 'Cloud not configured — email needs an internet connection and a linked account.' };
  const biz = businessIdentity(db);
  if (!biz.name || biz.name.toLowerCase() === 'my store' || !biz.address) {
    return { success: false, error: 'Set your store name and address in Settings → Receipt first. Marketing email must show them.' };
  }
  const { data: raw, error } = await sb.functions.invoke('email-blast', {
    body: { kind: args.kind, subject: args.subject, message: args.message, recipients: args.recipients, test_to: args.testTo, business: biz },
  });
  if (error) {
    let msg = error.message;
    try { const j = (await (error as unknown as { context?: Response }).context?.json()) as { error?: string } | undefined; if (j?.error) msg = j.error; } catch { /* keep generic */ }
    return { success: false, error: msg };
  }
  const data = (raw || {}) as { error?: string; sent?: number; suppressed?: number; failed?: number; requested?: number };
  if (data.error) return { success: false, error: String(data.error) };
  return { success: true, sent: data.sent, suppressed: data.suppressed, failed: data.failed, requested: data.requested };
}
