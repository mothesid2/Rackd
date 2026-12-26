import { randomUUID } from 'crypto';
import type Database from 'better-sqlite3';
import { nowCT, todayCT } from './utils/time';
import { enqueueInventorySnapshot, enqueuePackRow, enqueueStockMovement } from './supabase/sync';
import {
  Pack, QtyBreak, breakPrice, costChangeFlagged, packPrice, parsePacksCsv, mergePacks, round2, round4, toBaseUnits, unitCostFromPack, validatePacks, wholeNumber,
} from '../shared/packs';

type Db = Database.Database;

export interface PackRow extends Pack { product_id: number | null; product_barcode: string | null; is_active: number }
interface BreakRow extends QtyBreak { uid: string; product_id: number | null; product_barcode: string | null }

const DEFAULT_COST_CHANGE_PCT = 10;

export function costChangeThreshold(db: Db): number {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'cost_change_threshold_pct'").get() as { value: string } | undefined;
  const n = Number(row?.value);
  return row && Number.isFinite(n) && n >= 0 ? n : DEFAULT_COST_CHANGE_PCT;
}

function productRef(db: Db, productId: number): { id: number; barcode: string | null; name: string; price: number; cost: number } {
  const p = db.prepare('SELECT id, barcode, name, price, cost FROM products WHERE id = ?').get(productId) as
    { id: number; barcode: string | null; name: string; price: number; cost: number } | undefined;
  if (!p) throw new Error('Product not found');
  return p;
}

export function listPacks(db: Db, productId: number): PackRow[] {
  const p = db.prepare('SELECT barcode FROM products WHERE id = ?').get(productId) as { barcode: string | null } | undefined;
  return db.prepare(
    `SELECT * FROM product_packs WHERE is_active = 1 AND (product_barcode = ? OR (product_barcode IS NULL AND product_id = ?))
     ORDER BY sort_order, units_per_pack`
  ).all(p?.barcode ?? null, productId) as PackRow[];
}

export function listQtyBreaks(db: Db, productId: number): BreakRow[] {
  const p = db.prepare('SELECT barcode FROM products WHERE id = ?').get(productId) as { barcode: string | null } | undefined;
  return db.prepare(
    `SELECT * FROM product_qty_breaks WHERE is_active = 1 AND (product_barcode = ? OR (product_barcode IS NULL AND product_id = ?)) ORDER BY min_qty`
  ).all(p?.barcode ?? null, productId) as BreakRow[];
}

/** Adds `packs` and `qty_breaks` to product rows with two queries, whatever the number of rows. */
export function withPacks<T extends { id?: unknown; barcode?: unknown }>(db: Db, products: T[]): (T & { packs: PackRow[]; qty_breaks: BreakRow[] })[] {
  const group = <R extends { product_id: number | null; product_barcode: string | null }>(rows: R[]) => {
    const m = new Map<string, R[]>();
    for (const r of rows) {
      const k = r.product_barcode ? `b:${r.product_barcode}` : `i:${r.product_id}`;
      const list = m.get(k);
      if (list) list.push(r); else m.set(k, [r]);
    }
    return m;
  };
  const packs = group(db.prepare('SELECT * FROM product_packs WHERE is_active = 1 ORDER BY sort_order, units_per_pack').all() as PackRow[]);
  const breaks = group(db.prepare('SELECT * FROM product_qty_breaks WHERE is_active = 1 ORDER BY min_qty').all() as BreakRow[]);
  return products.map((p) => {
    const k = p.barcode ? `b:${p.barcode}` : `i:${p.id}`;
    return { ...p, packs: packs.get(k) ?? [], qty_breaks: breaks.get(k) ?? [] };
  });
}

/** Who already uses a barcode: an item, a variant or another pack. */
export function barcodeOwner(db: Db, code: string, except: { productId?: number; packUid?: string } = {}): string | null {
  const p = db.prepare('SELECT id, name FROM products WHERE barcode = ? AND id <> ?').get(code, except.productId ?? -1) as { name: string } | undefined;
  if (p) return p.name;
  const v = db.prepare('SELECT label FROM product_variants WHERE barcode = ?').get(code) as { label: string } | undefined;
  if (v) return v.label;
  const k = db.prepare('SELECT name FROM product_packs WHERE barcode = ? AND is_active = 1 AND uid <> ?').get(code, except.packUid ?? '') as { name: string } | undefined;
  return k ? `a pack named ${k.name}` : null;
}

/** Item barcode first, then variant, then pack. A pack match returns the item with `pack` set. */
export function findByBarcode(db: Db, code: string): Record<string, unknown> | undefined {
  const product = db.prepare('SELECT * FROM products WHERE barcode = ?').get(code) as Record<string, unknown> | undefined;
  if (product) return withPacks(db, [product])[0];

  const v = db.prepare('SELECT * FROM product_variants WHERE barcode = ? AND is_active = 1').get(code) as
    { id: number; product_id: number; label: string; price: number; stock_qty: number; sku: string } | undefined;
  if (v) {
    const parent = db.prepare('SELECT * FROM products WHERE id = ?').get(v.product_id) as Record<string, unknown> | undefined;
    if (parent) {
      return {
        ...parent, name: `${parent.name} — ${v.label}`, price: v.price, stock_qty: v.stock_qty,
        variant_id: v.id, variant_sku: v.sku, variant_label: v.label,
      };
    }
  }

  const pack = db.prepare('SELECT * FROM product_packs WHERE barcode = ? AND is_active = 1').get(code) as PackRow | undefined;
  if (!pack) return undefined;
  const owner = (pack.product_barcode
    ? db.prepare('SELECT * FROM products WHERE barcode = ?').get(pack.product_barcode)
    : db.prepare('SELECT * FROM products WHERE id = ?').get(pack.product_id)) as Record<string, unknown> | undefined;
  return owner ? { ...withPacks(db, [owner])[0], pack } : undefined;
}

export type PackInput = Omit<Pack, 'uid'> & { uid?: string };

/** Times a pack was received, sold or moved. The editor warns before removing one of these. */
export function packHistoryCount(db: Db, uid: string): number {
  return ['invoice_items', 'transaction_items', 'stock_movements'].reduce(
    (n, t) => n + (db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE pack_uid = ?`).get(uid) as { n: number }).n, 0);
}

/** Replaces an item's packs. A pack left out is switched off, never deleted, so its history still reads correctly. */
export function savePacks(db: Db, productId: number, input: PackInput[], breaks?: QtyBreak[]): PackRow[] {
  const product = productRef(db, productId);
  const num = (v: unknown) => (v === '' || v == null ? null : Number(v));
  const packs = input.map((p, i) => ({
    uid: p.uid || randomUUID(), name: String(p.name ?? '').trim(), units_per_pack: Number(p.units_per_pack),
    barcode: String(p.barcode ?? '').trim() || null, cost: num(p.cost), price: num(p.price),
    is_default_receiving: !!p.is_default_receiving, is_sellable: p.is_sellable !== false && p.is_sellable !== 0,
    sort_order: i, inner_pack_uid: p.inner_pack_uid || null, inner_qty: num(p.inner_qty),
  }));
  const errors = validatePacks(packs, product.barcode);
  const uids = new Set(packs.map((p) => p.uid));
  for (const p of packs) {
    if (!p.barcode) continue;
    const other = db.prepare('SELECT uid FROM product_packs WHERE barcode = ? AND is_active = 1').get(p.barcode) as { uid: string } | undefined;
    // A code moving between two packs of this same item is fine: both rows are rewritten below.
    if (other && uids.has(other.uid)) continue;
    const owner = barcodeOwner(db, p.barcode, { packUid: p.uid });
    if (owner) errors.push(`${p.name}: barcode ${p.barcode} is already used by ${owner}`);
  }
  if (errors.length) throw new Error(errors.join('. '));

  const now = nowCT();
  db.transaction(() => {
    const current = listPacks(db, productId);
    db.prepare(`UPDATE product_packs SET barcode = NULL WHERE uid IN (${[...uids].map(() => '?').join(',') || "''"})`).run(...uids);
    for (const old of current) {
      if (uids.has(old.uid)) continue;
      db.prepare('UPDATE product_packs SET is_active = 0, is_default_receiving = 0, updated_at = ? WHERE uid = ?').run(now, old.uid);
      enqueuePackRow('product_packs', old.uid, db);
    }
    for (const p of packs) {
      db.prepare(
        `INSERT INTO product_packs (uid, product_id, product_barcode, name, units_per_pack, barcode, cost, price, is_default_receiving, is_sellable,
           sort_order, inner_pack_uid, inner_qty, is_active, updated_at)
         VALUES (@uid, @pid, @code, @name, @units_per_pack, @barcode, @cost, @price, @def, @sell, @sort_order, @inner_pack_uid, @inner_qty, 1, @now)
         ON CONFLICT(uid) DO UPDATE SET product_id=excluded.product_id, product_barcode=excluded.product_barcode, name=excluded.name,
           units_per_pack=excluded.units_per_pack, barcode=excluded.barcode, cost=excluded.cost, price=excluded.price,
           is_default_receiving=excluded.is_default_receiving, is_sellable=excluded.is_sellable, sort_order=excluded.sort_order,
           inner_pack_uid=excluded.inner_pack_uid, inner_qty=excluded.inner_qty, is_active=1, updated_at=excluded.updated_at`
      ).run({
        uid: p.uid, pid: productId, code: product.barcode, name: p.name, units_per_pack: p.units_per_pack, barcode: p.barcode, cost: p.cost,
        price: p.price, def: p.is_default_receiving ? 1 : 0, sell: p.is_sellable ? 1 : 0, sort_order: p.sort_order,
        inner_pack_uid: p.inner_pack_uid, inner_qty: p.inner_qty, now,
      });
      enqueuePackRow('product_packs', p.uid, db);
    }
    if (breaks) saveQtyBreaks(db, productId, breaks);
  })();
  return listPacks(db, productId);
}

export function saveQtyBreaks(db: Db, productId: number, breaks: QtyBreak[]): void {
  const product = productRef(db, productId);
  const now = nowCT();
  const seen = new Set<number>();
  for (const b of breaks) {
    if (!Number.isInteger(Number(b.min_qty)) || Number(b.min_qty) < 2) throw new Error('A quantity break needs a whole number of 2 or more');
    if (!(Number(b.unit_price) >= 0)) throw new Error('A quantity break needs a unit price');
    if (seen.has(Number(b.min_qty))) throw new Error(`Two quantity breaks use ${b.min_qty}`);
    seen.add(Number(b.min_qty));
  }
  db.transaction(() => {
    const current = listQtyBreaks(db, productId);
    for (const old of current) {
      if (seen.has(old.min_qty)) continue;
      db.prepare('UPDATE product_qty_breaks SET is_active = 0, updated_at = ? WHERE uid = ?').run(now, old.uid);
      enqueuePackRow('product_qty_breaks', old.uid, db);
    }
    for (const b of breaks) {
      const uid = current.find((c) => c.min_qty === Number(b.min_qty))?.uid ?? randomUUID();
      db.prepare(
        `INSERT INTO product_qty_breaks (uid, product_id, product_barcode, min_qty, unit_price, is_active, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(uid) DO UPDATE SET unit_price = excluded.unit_price, is_active = 1, updated_at = excluded.updated_at`
      ).run(uid, productId, product.barcode, Number(b.min_qty), Number(b.unit_price), now);
      enqueuePackRow('product_qty_breaks', uid, db);
    }
  })();
}

/** The item's barcode changed (lottery packs rotate): its packs and breaks follow it. */
export function moveToBarcode(db: Db, productId: number, from: string | null, to: string | null): void {
  for (const table of ['product_packs', 'product_qty_breaks'] as const) {
    const rows = db.prepare(`SELECT uid FROM ${table} WHERE product_barcode = ? OR (product_barcode IS NULL AND product_id = ?)`).all(from, productId) as { uid: string }[];
    for (const r of rows) {
      db.prepare(`UPDATE ${table} SET product_barcode = ?, updated_at = ? WHERE uid = ?`).run(to, nowCT(), r.uid);
      enqueuePackRow(table, r.uid, db);
    }
  }
}

export function importPacksCsv(db: Db, text: string): { imported: number; items: number; errors: string[] } {
  const { rows, errors } = parsePacksCsv(text);
  const byItem = new Map<string, typeof rows>();
  for (const r of rows) { const l = byItem.get(r.item_barcode); if (l) l.push(r); else byItem.set(r.item_barcode, [r]); }
  let imported = 0, items = 0;
  for (const [code, list] of byItem) {
    const product = db.prepare('SELECT id FROM products WHERE barcode = ?').get(code) as { id: number } | undefined;
    if (!product) { errors.push(`${code}: no item has this barcode`); continue; }
    const merged = mergePacks(listPacks(db, product.id), list) as PackInput[];
    try { savePacks(db, product.id, merged); imported += list.length; items++; } catch (e) { errors.push(`${code}: ${(e as Error).message}`); }
  }
  return { imported, items, errors };
}

// ------------------------------------------------------------------ receiving

export interface ReceiveLine {
  product_id: number;
  /** Plain units (no pack). */
  qty_received?: number; unit_cost?: number;
  /** Pack entry: pack_qty packs plus loose units, priced per pack. */
  pack_uid?: string | null; pack_qty?: number; loose?: number; pack_cost?: number;
}

/** Books a delivery: stock in base units, last cost, one ledger movement per line. Returns the lines whose cost jumped. */
export function receiveInvoice(
  db: Db,
  data: { supplier: string; invoice_number?: string; date?: string; items: ReceiveLine[] },
  userId: number | null
): { id: number; flagged: { name: string; old_cost: number; new_cost: number }[] } {
  const threshold = costChangeThreshold(db);
  const flagged: { name: string; old_cost: number; new_cost: number }[] = [];
  const id = db.transaction(() => {
    const lines = data.items.map((item) => {
      const product = productRef(db, item.product_id);
      if (!item.pack_uid) {
        const qty = wholeNumber(item.qty_received, `${product.name}: quantity`);
        const unit = round4(Number(item.unit_cost) || 0);
        return { product, qty, unit, total: qty * unit, pack: null as PackRow | null, pack_qty: null as number | null, loose: null as number | null, pack_cost: null as number | null };
      }
      const pack = db.prepare('SELECT * FROM product_packs WHERE uid = ? AND is_active = 1').get(item.pack_uid) as PackRow | undefined;
      if (!pack || !listPacks(db, product.id).some((p) => p.uid === pack.uid)) throw new Error(`${product.name}: that pack was removed. Pick it again.`);
      const pack_qty = wholeNumber(item.pack_qty, `${product.name}: pack quantity`);
      const loose = wholeNumber(item.loose, `${product.name}: loose units`);
      const qty = toBaseUnits(pack_qty, pack.units_per_pack, loose);
      const pack_cost = Number(item.pack_cost ?? pack.cost ?? product.cost * pack.units_per_pack);
      if (!Number.isFinite(pack_cost) || pack_cost < 0) throw new Error(`${product.name}: enter the cost of one ${pack.name}`);
      const unit = unitCostFromPack(pack_cost, pack.units_per_pack);
      return { product, qty, unit, total: pack_qty * pack_cost + loose * unit, pack, pack_qty, loose, pack_cost };
    });
    if (!lines.length) throw new Error('Add at least one item');
    for (const l of lines) if (l.qty <= 0) throw new Error(`${l.product.name}: enter how many were received`);

    const invoiceId = Number(db.prepare(
      'INSERT INTO invoices (supplier, invoice_number, date, total_cost, received_by) VALUES (?, ?, ?, ?, ?)'
    ).run(data.supplier, data.invoice_number || null, data.date || todayCT(), round2(lines.reduce((s, l) => s + l.total, 0)), userId).lastInsertRowid);

    for (const l of lines) {
      const flag = costChangeFlagged(l.product.cost, l.unit, threshold);
      if (flag) flagged.push({ name: l.product.name, old_cost: l.product.cost, new_cost: l.unit });
      db.prepare(
        `INSERT INTO invoice_items (invoice_id, product_id, qty_received, unit_cost, pack_uid, pack_name, pack_qty, units_per_pack, loose_qty, pack_cost, prev_unit_cost, cost_flagged)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(invoiceId, l.product.id, l.qty, l.unit, l.pack?.uid ?? null, l.pack?.name ?? null, l.pack_qty, l.pack?.units_per_pack ?? null, l.loose, l.pack_cost, l.product.cost, flag ? 1 : 0);
      db.prepare('UPDATE products SET stock_qty = stock_qty + ?, cost = ?, updated_at = ? WHERE id = ?').run(l.qty, l.unit, nowCT(), l.product.id);
      if (l.pack && l.pack.cost !== l.pack_cost) {
        db.prepare('UPDATE product_packs SET cost = ?, updated_at = ? WHERE uid = ?').run(l.pack_cost, nowCT(), l.pack.uid);
        enqueuePackRow('product_packs', l.pack.uid, db);
      }
      // Received stock must reach the other registers: record the movement and refresh the cloud snapshot.
      enqueueStockMovement(l.product.id, l.qty, 'receive', db, l.pack ? { uid: l.pack.uid, qty: l.pack_qty as number } : null);
      enqueueInventorySnapshot(l.product.id, 'manual', db);
    }
    return invoiceId;
  })();
  return { id, flagged };
}

// ------------------------------------------------------------------ selling

export interface SaleLine {
  product_id: number | null; variant_id?: number; qty: number; unit_price: number; line_total: number;
  description?: string; category?: string;
  pack_uid?: string | null; pack_qty?: number | null; original_item_id?: number | null;
  pack_name?: string | null; units_per_pack?: number | null;
}

/** Checks a checkout line and fills its pack fields. The database decides the pack size, not the screen. */
export function resolveSaleLine(db: Db, item: SaleLine): SaleLine {
  if (item.product_id && !Number.isInteger(item.qty)) throw new Error('Quantities must be whole numbers');
  if (!item.pack_uid) return { ...item, pack_uid: null, pack_qty: null, pack_name: null, units_per_pack: null };
  if (item.original_item_id) {
    // A return uses the pack as it was sold, even if the pack was edited since.
    const o = db.prepare('SELECT pack_uid, pack_name, units_per_pack FROM transaction_items WHERE id = ?').get(item.original_item_id) as
      { pack_uid: string | null; pack_name: string | null; units_per_pack: number | null } | undefined;
    if (!o || o.pack_uid !== item.pack_uid || !o.units_per_pack) throw new Error('That pack is not on the original receipt');
    const whole = item.qty % o.units_per_pack === 0;
    return { ...item, pack_name: o.pack_name, units_per_pack: whole ? o.units_per_pack : null, pack_qty: whole ? item.qty / o.units_per_pack : null, pack_uid: whole ? o.pack_uid : null };
  }
  const pack = db.prepare('SELECT * FROM product_packs WHERE uid = ? AND is_active = 1').get(item.pack_uid) as PackRow | undefined;
  if (!pack || !item.product_id || !listPacks(db, item.product_id).some((p) => p.uid === pack.uid)) throw new Error('A pack on this sale was removed. Take the line off and add it again.');
  if (!pack.is_sellable) throw new Error(`${pack.name} is not set up for sale`);
  if (!Number.isInteger(item.pack_qty) || !item.pack_qty) throw new Error('Pack quantities must be whole numbers');
  const qty = (item.pack_qty as number) * pack.units_per_pack;
  if (qty !== item.qty) throw new Error(`${pack.name} now holds ${pack.units_per_pack} units. Take the line off and add it again.`);
  return { ...item, unit_price: item.line_total / qty, pack_name: pack.name, units_per_pack: pack.units_per_pack };
}

/** True when the line's price is not one the item allows: shelf price, quantity break, pack price or the original sale. */
export function isPriceOverride(db: Db, item: SaleLine): boolean {
  const off = (a: number, b: number) => Math.abs(a - b) > 0.005;
  if (item.original_item_id && item.qty < 0) {
    const o = db.prepare('SELECT unit_price FROM transaction_items WHERE id = ?').get(item.original_item_id) as { unit_price: number } | undefined;
    if (o) return off(item.unit_price, o.unit_price);
  }
  if (item.variant_id) {
    const v = db.prepare('SELECT price FROM product_variants WHERE id = ?').get(item.variant_id) as { price: number } | undefined;
    return !!v && off(item.unit_price || 0, v.price);
  }
  if (!item.product_id) return false;
  const p = db.prepare('SELECT price FROM products WHERE id = ?').get(item.product_id) as { price: number } | undefined;
  if (!p) return false;
  if (item.pack_uid && item.pack_qty) {
    const pack = db.prepare('SELECT * FROM product_packs WHERE uid = ?').get(item.pack_uid) as PackRow | undefined;
    return !!pack && off(item.line_total / item.pack_qty, packPrice(pack, p.price));
  }
  return off(item.unit_price || 0, p.price) && off(item.unit_price || 0, breakPrice(p.price, item.qty, listQtyBreaks(db, item.product_id)));
}

// ------------------------------------------------------------------ reports

export function salesByPack(db: Db, start: string, end: string) {
  return db.prepare(
    `SELECT COALESCE(p.name, ti.description, 'Item') AS name, p.category, ti.pack_name, ti.units_per_pack,
            SUM(ti.pack_qty) AS packs, SUM(ti.qty) AS units, SUM(ti.line_total) AS sales
     FROM transaction_items ti JOIN transactions t ON t.id = ti.transaction_id LEFT JOIN products p ON p.id = ti.product_id
     WHERE t.payment_status = 'completed' AND t.created_at >= ? AND t.created_at < ?
     GROUP BY COALESCE(ti.product_id, ti.description), ti.pack_name, ti.units_per_pack ORDER BY name, ti.units_per_pack`
  ).all(start, end);
}

export function receivingByPack(db: Db, start: string, end: string) {
  return db.prepare(
    `SELECT i.id AS invoice_id, i.date, i.supplier, p.name, ii.pack_name, ii.units_per_pack, ii.pack_qty, ii.loose_qty, ii.qty_received, ii.pack_cost, ii.unit_cost
     FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id LEFT JOIN products p ON p.id = ii.product_id
     WHERE i.date >= ? AND i.date <= ? ORDER BY i.date DESC, i.id DESC`
  ).all(start, end);
}

export function costTrend(db: Db, productId: number) {
  return db.prepare(
    `SELECT i.date, i.supplier, ii.unit_cost, ii.prev_unit_cost, ii.pack_name, ii.pack_cost, ii.cost_flagged
     FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id WHERE ii.product_id = ? ORDER BY i.date, i.id`
  ).all(productId);
}
