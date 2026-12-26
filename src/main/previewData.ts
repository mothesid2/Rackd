// Sample shop for Rackd POS Preview. Runs once, on the first start of a preview.
import { randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import type Database from 'better-sqlite3';
import { DateTime } from 'luxon';
import { answerCount, countResults, enterCounts, generateCount, recordStockLoss, submitCount } from './counts';
import { savePacks } from './packs';
import { isPreview } from './preview';
import { TZ } from './utils/time';

const STAFF: [string, string, string][] = [['Alex Owner', 'admin', '1111'], ['Morgan Manager', 'manager', '2222'], ['Casey Cashier', 'cashier', '3333']];
type Item = [name: string, vendor: string, price: number, cost: number, stock: number, pack?: [name: string, units: number, price: number]];
const ITEMS: Record<string, Item[]> = {
  Snacks: [['Trail Mix 6 oz', 'Prairie Foods', 2.99, 1.35, 42, ['Case', 12, 32.99]], ['Granola Bar, Honey', 'Prairie Foods', 1.79, 0.7, 96, ['Box', 24, 36.99]], ['Roasted Almonds', 'Prairie Foods', 3.49, 1.6, 31], ['Popcorn, Sea Salt', 'Northside Distributing', 2.49, 0.95, 27], ['Tortilla Chips', 'Northside Distributing', 3.29, 1.4, 4], ['Dark Chocolate Bar', 'Harbor Goods', 3.99, 1.8, 38]],
  Drinks: [['Spring Water 16 oz', 'Clearwater Drinks', 1.49, 0.35, 180, ['Case', 24, 29.99]], ['Cola 20 oz', 'Clearwater Drinks', 2.29, 0.95, 88, ['Case', 24, 47.99]], ['Orange Juice 16 oz', 'Clearwater Drinks', 3.49, 1.7, 12], ['Cold Brew Coffee 12 oz', 'Harbor Goods', 4.29, 1.95, 19]],
  Accessories: [['Charging Cable 6 ft', 'Northline Mobile', 12.99, 4.1, 23], ['Car Phone Mount', 'Northline Mobile', 17.99, 6.5, 8], ['Wired Earbuds', 'Northline Mobile', 9.99, 3.2, 15], ['Pocket Lighter', 'Harbor Goods', 1.99, 0.6, 140, ['Display', 50, 84.99]]],
};

export function seedPreview(db: Database.Database): void {
  if (!isPreview() || db.prepare('SELECT 1 FROM users').get()) return;
  db.transaction(() => {
    const set = (k: string, v: string) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(k, v);
    // made-up business and store ids: some screens need one, and nothing is ever sent
    set('license_cache', JSON.stringify({ active: true, tier: 'pro', features: [], expires_at: null, tenant_id: '00000000-0000-4000-8000-00000000d3e0', location_id: '00000000-0000-4000-8000-00000000d3e1', license_key: 'PREVIEW' }));
    set('license_last_check', new Date().toISOString());
    set('terminal_type', 'mock');

    const people = STAFF.map(([name, role, pin]) => {
      const uid = randomUUID();
      const id = Number(db.prepare('INSERT INTO users (uid, username, name, role, pin_hash, password_hash, is_active, must_change_password, must_change_pin) VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0)')
        .run(uid, name.split(' ')[0].toLowerCase(), name, role, bcrypt.hashSync(pin, 8), role === 'cashier' ? null : bcrypt.hashSync('preview', 8)).lastInsertRowid);
      return { id, uid, name };
    });
    const manager = people[1], cashier = people[2];

    let n = 0;
    const products: { id: number; name: string; category: string; price: number }[] = [];
    for (const [category, items] of Object.entries(ITEMS)) {
      db.prepare('INSERT OR IGNORE INTO categories (uid, name) VALUES (?, ?)').run(randomUUID(), category);
      for (const [name, vendor, price, cost, stock, pack] of items) {
        const barcode = `90000000${String(++n).padStart(4, '0')}`;
        const id = Number(db.prepare('INSERT INTO products (barcode, name, category, vendor, price, cost, stock_qty, low_stock_threshold, is_taxable) VALUES (?, ?, ?, ?, ?, ?, ?, 6, 1)').run(barcode, name, category, vendor, price, cost, stock).lastInsertRowid);
        if (pack) savePacks(db, id, [{ uid: randomUUID(), name: pack[0], units_per_pack: pack[1], barcode: `8${barcode.slice(1)}`, price: pack[2], cost: Math.round(cost * pack[1] * 100) / 100, is_default_receiving: true, is_sellable: true }] as Parameters<typeof savePacks>[2]);
        products.push({ id, name, category, price });
      }
    }
    for (const [first, last, phone] of [['Jamie', 'Rivera', '5550100101'], ['Taylor', 'Brooks', '5550100102'], ['Jordan', 'Kim', '5550100103']]) db.prepare('INSERT INTO customers (uid, first_name, last_name, phone, loyalty_points) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), first, last, phone, 120);

    const now = DateTime.now().setZone(TZ), cents = (x: number) => Math.round(x * 100) / 100;
    for (let i = 119; i >= 0; i--) {
      const at = (i < 8 ? now.minus({ minutes: i * 3 + 1 }) : now.minus({ days: 1 + Math.floor((i - 8) / 4) }).set({ hour: 9 + (i * 3) % 11, minute: (i * 17) % 60 })).toISO() as string;
      const lines = [products[(i * 5) % products.length], products[(i * 7 + 3) % products.length]].slice(0, 1 + (i % 2)).map((p, k) => ({ ...p, qty: 1 + ((i + k) % 3) }));
      const subtotal = cents(lines.reduce((s, l) => s + l.qty * l.price, 0)), tax = cents(subtotal * 0.0825), total = cents(subtotal + tax), card = i % 2 === 0;
      const id = db.prepare(`INSERT INTO transactions (cashier_id, subtotal, tax_rate, tax_amount, discount_amount, total, payment_method, payment_status, cash_tendered, change_given, card_type, last4, auth_code, created_at)
        VALUES (?, ?, 0.0825, ?, 0, ?, ?, 'completed', ?, 0, ?, ?, ?, ?)`).run(cashier.id, subtotal, tax, total, card ? 'card' : 'cash', card ? null : total, card ? 'VISA' : null, card ? '4242' : null, card ? 'PREVIEW' : null, at).lastInsertRowid;
      for (const l of lines) db.prepare('INSERT INTO transaction_items (transaction_id, product_id, qty, unit_price, line_total, description, category) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, l.id, l.qty, l.price, cents(l.qty * l.price), l.name, l.category);
    }
    for (const back of [1, 2, 3]) db.prepare("INSERT INTO time_clock (uid, employee_uid, employee_name, clock_in, clock_out, source) VALUES (?, ?, ?, ?, ?, 'pos')").run(randomUUID(), cashier.uid, cashier.name, now.minus({ days: back }).set({ hour: 9, minute: 2 }).toUTC().toISO(), now.minus({ days: back }).set({ hour: 17, minute: 4 }).toUTC().toISO());

    // one finished count, one waiting for answers, one printed
    const by = { uid: manager.uid, name: manager.name };
    const count = (category: string, off: number[]) => {
      const c = generateCount(db, by, { p_session: randomUUID(), p_category: category, p_options: { which: 'all' } });
      enterCounts(db, by, { p_session: c.uid, p_entries: c.items.map((i, k) => ({ uid: randomUUID(), item: i.uid, type: 'count', units: Math.max(0, (db.prepare('SELECT stock_qty FROM products WHERE barcode = ?').pluck().get(i.barcode) as number) + (off[k] ?? 0)), at: new Date().toISOString() })) });
      submitCount(db, c.uid);
      return c.uid;
    };
    const done = count('Drinks', [-3, 0, 1]);
    answerCount(db, by, { p_session: done, p_answers: countResults(db, done).items.filter((i) => i.difference).map((i) => ({ uid: randomUUID(), item: i.uid, answer: 'yes', reason: 'count_correction', note: null, at: new Date().toISOString() })) });
    count('Snacks', [-2, 0, 4, -1]);
    generateCount(db, by, { p_session: randomUUID(), p_category: 'Accessories', p_options: { which: 'all' } });
    recordStockLoss(db, by, products[4].id, -2, 'damaged', 'Crushed in delivery');
  })();
}
