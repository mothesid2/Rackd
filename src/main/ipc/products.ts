import { ipcMain } from 'electron';
import { DateTime } from 'luxon';
import { getDb } from '../db/schema';
import { nowCT, getBusinessTZ } from '../utils/time';
import { getCurrentSession } from './auth';
import { assertWritable } from '../supabase/licenseCheck';
import { enqueueInventorySnapshot, enqueueStockMovement } from '../supabase/sync';
import { recordStockLoss } from '../counts';
import { requirePermission, costsHidden, getEmployee } from '../permissions';
import { barcodeOwner, findByBarcode, listPacks, moveToBarcode, withPacks } from '../packs';
import { packsToOrder } from '../../shared/packs';

type NewProductInput = {
  barcode?: string; name: string; category?: string; vendor?: string;
  price: number; cost: number; stock_qty: number; low_stock_threshold: number;
  age_restricted?: number; low_stock_alert?: number; is_taxable?: number;
};


export function insertProduct(db: ReturnType<typeof getDb>, product: NewProductInput): number | bigint {
  let newId: number | bigint = 0;
  if (product.barcode) {
    const pack = db.prepare('SELECT name FROM product_packs WHERE barcode = ? AND is_active = 1').get(product.barcode) as { name: string } | undefined;
    if (pack) throw new Error(`Barcode ${product.barcode} already belongs to a pack named ${pack.name}`);
  }
  db.transaction(() => {
    const result = db
      .prepare(
        `INSERT INTO products (barcode, name, category, vendor, price, cost, stock_qty, low_stock_threshold, age_restricted, low_stock_alert, is_taxable)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        product.barcode || null,
        product.name,
        product.category || null,
        product.vendor || null,
        product.price,
        product.cost,
        product.stock_qty,
        product.low_stock_threshold,
        product.age_restricted ? 1 : 0,
        product.low_stock_alert === 0 ? 0 : 1,
        product.is_taxable === 0 ? 0 : 1
      );
    newId = result.lastInsertRowid;
    
    enqueueInventorySnapshot(Number(newId), 'manual', db);
    if (product.stock_qty) enqueueStockMovement(Number(newId), product.stock_qty, 'receive', db);
  })();
  return newId;
}

/** Costs leave this process only for people who may see them; saving an item without them keeps the cost on file. */
const COST_FIELDS = ['cost', 'pack_cost', 'default_pack_cost', 'order_cost'];
function hideCosts(): boolean {
  const s = getCurrentSession();
  return !!s && costsHidden(getDb(), s.userId);
}
function forViewer<T>(value: T): T {
  if (!hideCosts()) return value;
  const strip = (v: unknown): unknown => Array.isArray(v) ? v.map(strip)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, COST_FIELDS.includes(k) ? null : strip(x)])) : v;
  return strip(value) as T;
}

export function registerProductHandlers(): void {
  ipcMain.handle('products:getAll', async (_event, filters?: { category?: string; lowStock?: boolean }) => {
    try {
      const db = getDb();
      let sql = 'SELECT * FROM products WHERE 1=1';
      const params: (string | number)[] = [];

      if (filters?.category) {
        sql += ' AND category = ?';
        params.push(filters.category);
      }
      if (filters?.lowStock) {
        sql += ' AND stock_qty <= low_stock_threshold AND low_stock_alert = 1';
      }
      sql += ' ORDER BY name';
      const rows = db.prepare(sql).all(...params);
      return { success: true, products: forViewer(withPacks(db, rows as Record<string, unknown>[])) };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:getByBarcode', async (_event, barcode: string) => {
    try {
      const db = getDb();
      return { success: true, product: forViewer(findByBarcode(db, barcode)) };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:getVariants', async (_event, productId: number) => {
    try {
      const db = getDb();
      const variants = db.prepare('SELECT * FROM product_variants WHERE product_id = ? ORDER BY label').all(productId);
      return { success: true, variants: forViewer(variants) };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:addVariants', async (_event, productId: number, rows: Array<{
    sku?: string; label: string; barcode?: string; price?: number; cost?: number; stock_qty?: number;
  }>) => {
    try {
      const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
      if (getCurrentSession()?.role !== 'manager') return { success: false, error: 'Manager access required' };
      const db = getDb();
      const insert = db.prepare(`
        INSERT OR IGNORE INTO product_variants (product_id, sku, label, barcode, price, cost, stock_qty)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      let added = 0; const skipped: string[] = [];
      db.transaction(() => {
        for (const r of rows) {
          if (!r.label) continue;
          const res = insert.run(productId, r.sku || null, r.label, r.barcode || null,
            r.price || 0, r.cost || 0, r.stock_qty || 0);
          if (res.changes > 0) added++; else skipped.push(r.sku || r.label);
        }
      })();
      return { success: true, added, skipped };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:updateVariant', async (_event, id: number, data: Record<string, unknown>) => {
    try {
      const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
      if (getCurrentSession()?.role !== 'manager') return { success: false, error: 'Manager access required' };
      const db = getDb();
      const allowed = ['sku', 'label', 'barcode', 'price', 'cost', 'stock_qty', 'is_active'].filter((c) => c !== 'cost' || !hideCosts());
      const fields = Object.keys(data).filter((k) => allowed.includes(k));
      if (fields.length === 0) return { success: false, error: 'No valid fields' };
      const sets = fields.map((f) => `${f} = ?`).join(', ');
      db.prepare(`UPDATE product_variants SET ${sets} WHERE id = ?`).run(...fields.map((f) => data[f]), id);
      return { success: true };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:deleteVariant', async (_event, id: number) => {
    try {
      const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
      if (getCurrentSession()?.role !== 'manager') return { success: false, error: 'Manager access required' };
      const db = getDb();
      db.prepare('DELETE FROM product_variants WHERE id = ?').run(id);
      return { success: true };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:search', async (_event, query: string) => {
    try {
      const db = getDb();
      const like = `%${query}%`;
      const products = db
        .prepare(
          'SELECT * FROM products WHERE name LIKE ? OR barcode LIKE ? OR category LIKE ? ORDER BY name LIMIT 30'
        )
        .all(like, like, like);
      return { success: true, products: forViewer(withPacks(db, products as Record<string, unknown>[])) };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:add', async (_event, product: NewProductInput) => {
    try {
      const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
      if (getCurrentSession()?.role !== 'manager') return { success: false, error: 'Manager access required' };
      const db = getDb();
      const newId = insertProduct(db, product);
      return { success: true, id: newId };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  
  
  
  
  
  
  
  ipcMain.handle('products:quickAddFromSale', async (_event, product: NewProductInput) => {
    try {
      const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
      if (!getCurrentSession()) return { success: false, error: 'Not signed in' };
      const db = getDb();
      const newId = insertProduct(db, product);
      return { success: true, id: newId };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:update', async (_event, id: number, data: Record<string, unknown>) => {
    try {
      const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
      if (getCurrentSession()?.role !== 'manager') return { success: false, error: 'Manager access required' };
      const db = getDb();
      const allowed = ['barcode', 'name', 'category', 'vendor', 'price', 'cost', 'stock_qty', 'low_stock_threshold', 'age_restricted', 'low_stock_alert', 'is_taxable', 'pricing_group_uid'].filter((c) => c !== 'cost' || !hideCosts());
      const fields = Object.keys(data).filter((k) => allowed.includes(k));
      if (fields.length === 0) return { success: false, error: 'No valid fields' };

      const sets = fields.map((f) => `${f} = ?`).join(', ');
      const vals = fields.map((f) => data[f]);
      db.transaction(() => {
        let prevStock: number | null = null;
        if (fields.includes('stock_qty')) {
          prevStock = (db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(id) as { stock_qty: number } | undefined)?.stock_qty ?? null;
        }
        const prevBarcode = fields.includes('barcode')
          ? ((db.prepare('SELECT barcode FROM products WHERE id = ?').get(id) as { barcode: string | null } | undefined)?.barcode ?? null)
          : null;
        db.prepare(`UPDATE products SET ${sets}, updated_at = ? WHERE id = ?`).run(...vals, nowCT(), id);
        
        
        enqueueInventorySnapshot(id, 'manual', db);
        const newBarcode = fields.includes('barcode') ? ((data.barcode as string | null) || null) : null;
        if (fields.includes('barcode') && newBarcode !== prevBarcode) {
          const owner = newBarcode ? barcodeOwner(db, newBarcode, { productId: id }) : null;
          if (owner) throw new Error(`Barcode ${newBarcode} is already used by ${owner}`);
          moveToBarcode(db, id, prevBarcode, newBarcode);
        }
        if (newBarcode && newBarcode !== prevBarcode) {
          // Barcode rotated (e.g. a new lottery pack): the stock ledger is keyed by barcode, so carry the full
          // current count onto the new barcode instead of leaving it at zero.
          const cur = (db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(id) as { stock_qty: number } | undefined)?.stock_qty ?? 0;
          if (cur) enqueueStockMovement(id, cur, 'manual', db);
        } else if (prevStock != null) {
          const delta = Number(data.stock_qty) - prevStock;
          if (delta) enqueueStockMovement(id, delta, 'manual', db);
        }
      })();
      return { success: true };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:adjustStock', async (_event, id: number, delta: number, reason: string | { code: string; note?: string }, override?: string, pack?: { uid: string; qty: number } | null) => {
    try {
      const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
      if (!Number.isInteger(delta) || !delta) return { success: false, error: 'Enter a whole number of units' };
      const db = getDb();
      const perm = requirePermission('inventory_adjust', { override, action: 'inventory_adjust' }, db);
      if (!perm.ok) return { success: false, error: perm.error, needsOverride: perm.needsOverride };
      db.transaction(() => {
        db.prepare(
          `UPDATE products SET stock_qty = MAX(0, stock_qty + ?), updated_at = ? WHERE id = ?`
        ).run(delta, nowCT(), id);
        
        enqueueInventorySnapshot(id, 'manual', db);
        
        enqueueStockMovement(id, delta, 'manual', db, pack ?? null);
        const s = getCurrentSession(), by = s?.userId ? getEmployee(db, s.userId) : null;
        if (reason && typeof reason === 'object') recordStockLoss(db, { uid: by?.uid ?? '', name: by?.name ?? '' }, id, delta, reason.code, reason.note ?? null);
      })();
      return { success: true };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:clearAll', async () => {
    try {
      const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
      if (getCurrentSession()?.role !== 'manager') return { success: false, error: 'Manager access required' };
      const db = getDb();
      db.transaction(() => {
        db.exec(`UPDATE transaction_items SET product_id = NULL`);
        db.exec(`DELETE FROM invoice_items`);
        db.exec(`DELETE FROM products`);
      })();
      return { success: true };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:delete', async (_event, id: number) => {
    try {
      const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
      if (getCurrentSession()?.role !== 'manager') return { success: false, error: 'Manager access required' };
      const db = getDb();
      db.transaction(() => {
        db.prepare(`UPDATE transaction_items SET product_id = NULL WHERE product_id = ?`).run(id);
        db.prepare(`DELETE FROM invoice_items WHERE product_id = ?`).run(id);
        db.prepare(`DELETE FROM products WHERE id = ?`).run(id);
      })();
      return { success: true };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:getSaleHistory', async (_event, productId: number) => {
    try {
      const db = getDb();
      const rows = db.prepare(`
        SELECT ti.qty, ti.unit_price, ti.line_total, ti.pack_name, ti.pack_qty, ti.units_per_pack,
               t.id AS txn_id, t.created_at, t.payment_method,
               COALESCE(NULLIF(TRIM(u.name), ''), u.username) AS cashier_name
        FROM transaction_items ti
        JOIN transactions t ON t.id = ti.transaction_id
        LEFT JOIN users u ON u.id = t.cashier_id
        WHERE ti.product_id = ?
        ORDER BY t.created_at DESC
        LIMIT 200
      `).all(productId);
      return { success: true, history: rows };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  
  ipcMain.handle('products:reorderReport', async (_event, windowDays = 30) => {
    try {
      const db = getDb();
      const days = Math.max(1, Number(windowDays) || 30);
      const cutoff = DateTime.now().setZone(getBusinessTZ()).minus({ days }).toISODate();

      
      const rows = db.prepare(`
        SELECT p.id, p.name, p.barcode, p.vendor, p.category,
               p.stock_qty + COALESCE(vs.vstock, 0) AS stock_qty,
               p.low_stock_threshold, p.low_stock_alert,
               COALESCE(SUM(CASE WHEN t.id IS NOT NULL AND ti.qty > 0 THEN ti.qty ELSE 0 END), 0) AS sold
        FROM products p
        LEFT JOIN (SELECT product_id, SUM(stock_qty) AS vstock FROM product_variants GROUP BY product_id) vs
          ON vs.product_id = p.id
        LEFT JOIN transaction_items ti ON ti.product_id = p.id
        LEFT JOIN transactions t
          ON t.id = ti.transaction_id
         AND t.payment_status = 'completed'
         AND substr(t.created_at, 1, 10) >= ?
        GROUP BY p.id
        ORDER BY p.name
      `).all(cutoff) as Array<{
        id: number; name: string; barcode: string | null; vendor: string | null;
        category: string | null; stock_qty: number; low_stock_threshold: number;
        low_stock_alert: number; sold: number;
      }>;

      const reorder: object[] = [];
      const deadStock: object[] = [];

      for (const r of rows) {
        
        if (!r.low_stock_alert) continue;
        const velocity = r.sold / days;                       
        const daysRemaining = velocity > 0 ? r.stock_qty / velocity : null;
        const targetStock = Math.ceil(r.sold * 1.2);          
        const suggestedQty = Math.max(0, targetStock - r.stock_qty);

        
        if (r.sold === 0) {
          if (r.stock_qty > 0) {
            deadStock.push({
              id: r.id, name: r.name, vendor: r.vendor,
              category: r.category, stock_qty: r.stock_qty,
            });
          }
          continue;
        }

        
        const lowStock = r.stock_qty <= r.low_stock_threshold;
        const runningOut = daysRemaining != null && daysRemaining <= 14;
        if (!lowStock && !runningOut) continue;

        const pack = listPacks(db, r.id).find((k) => k.is_default_receiving) ?? null;
        let priority: 'CRITICAL' | 'URGENT' | 'NORMAL' = 'NORMAL';
        if (daysRemaining != null) {
          if (daysRemaining <= 3) priority = 'CRITICAL';
          else if (daysRemaining <= 7) priority = 'URGENT';
        }
        if (r.stock_qty === 0) priority = 'CRITICAL';

        reorder.push({
          id: r.id, name: r.name, barcode: r.barcode, vendor: r.vendor, category: r.category,
          current_stock: r.stock_qty, low_stock_threshold: r.low_stock_threshold,
          sold_30d: r.sold, daily_velocity: Math.round(velocity * 100) / 100,
          days_remaining: daysRemaining == null ? null : Math.floor(daysRemaining),
          suggested_qty: suggestedQty, priority,
          pack: pack ? { name: pack.name, units_per_pack: pack.units_per_pack } : null,
          suggested_packs: pack ? packsToOrder(suggestedQty, pack.units_per_pack) : null,
        });
      }

      const order = { CRITICAL: 0, URGENT: 1, NORMAL: 2 } as const;
      reorder.sort((a, b) =>
        order[(a as { priority: keyof typeof order }).priority] -
        order[(b as { priority: keyof typeof order }).priority] ||
        ((a as { days_remaining: number | null }).days_remaining ?? 1e9) -
        ((b as { days_remaining: number | null }).days_remaining ?? 1e9));

      return { success: true, windowDays: days, reorder, deadStock };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });

  ipcMain.handle('products:importCSV', async (_event, csvText: string) => {
    try {
      const w = assertWritable('inventory_edit'); if (!w.ok) return { success: false, error: w.error };
      if (getCurrentSession()?.role !== 'manager') return { success: false, error: 'Manager access required' };
      const db = getDb();
      const lines = csvText.trim().split('\n');
      if (lines.length < 2) return { success: false, error: 'No data rows' };

      const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
      let imported = 0;

      // Upsert (not INSERT OR REPLACE): REPLACE deletes the row and re-inserts it under a new id, orphaning its sales history.
      const insert = db.prepare(`
        INSERT INTO products (barcode, name, category, vendor, price, cost, stock_qty, low_stock_threshold, age_restricted)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(barcode) DO UPDATE SET
          name = excluded.name, category = excluded.category, vendor = excluded.vendor, price = excluded.price,
          cost = excluded.cost, stock_qty = excluded.stock_qty, low_stock_threshold = excluded.low_stock_threshold,
          age_restricted = excluded.age_restricted, updated_at = datetime('now')
      `);

      const truthy = (v: string) => /^(1|y|yes|true|t)$/i.test(v.trim());

      const insertMany = db.transaction((rows: string[][]) => {
        for (const row of rows) {
          const get = (key: string) => row[headers.indexOf(key)]?.trim() || '';
          const bc = get('barcode') || null;
          const before = bc ? (db.prepare('SELECT id, stock_qty FROM products WHERE barcode = ?').get(bc) as { id: number; stock_qty: number } | undefined) : undefined;
          const res = insert.run(
            bc,
            get('name'),
            get('category') || null,
            get('vendor') || get('brand') || null,
            parseFloat(get('price')) || 0,
            parseFloat(get('cost')) || 0,
            parseInt(get('stock_qty') || get('stock')) || 0,
            parseInt(get('low_stock_threshold') || get('threshold')) || 5,
            truthy(get('age_restricted') || get('age_restriction') || get('21+')) ? 1 : 0
          );
          
          const pid = before ? before.id : Number(res.lastInsertRowid);
          enqueueInventorySnapshot(pid, 'manual', db);
          const newQty = parseInt(get('stock_qty') || get('stock')) || 0;
          const delta = newQty - (before ? before.stock_qty : 0);
          if (delta) enqueueStockMovement(pid, delta, 'manual', db);
          imported++;
        }
      });

      const rows = lines.slice(1).map((l) => l.split(','));
      insertMany(rows);
      return { success: true, imported };
    } catch (err) {
      return { success: false, error: String(err) };
    }
  });
}
