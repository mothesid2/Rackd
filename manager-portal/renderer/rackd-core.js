// Generated from src/shared by scripts/build-core-browser.js. Do not edit.
(function (root) {
var defs = {
"packs": function (exports, require) {
"use strict";
// Pack math. Stock is always a whole number of base units (the smallest unit sold); packs only change how it is
// entered, priced and shown. No Electron or DOM imports: the POS, both portals and the staff app all use this file.
Object.defineProperty(exports, "__esModule", { value: true });
exports.PACK_CSV_HEADER = void 0;
exports.round2 = round2;
exports.round4 = round4;
exports.wholeNumber = wholeNumber;
exports.toBaseUnits = toBaseUnits;
exports.splitUnits = splitUnits;
exports.plural = plural;
exports.packLabel = packLabel;
exports.defaultPack = defaultPack;
exports.formatStock = formatStock;
exports.packStructure = packStructure;
exports.unitCostFromPack = unitCostFromPack;
exports.packsToOrder = packsToOrder;
exports.costChangePercent = costChangePercent;
exports.costChangeFlagged = costChangeFlagged;
exports.packPrice = packPrice;
exports.packLine = packLine;
exports.breakPrice = breakPrice;
exports.validatePacks = validatePacks;
exports.parseCsvLine = parseCsvLine;
exports.parsePacksCsv = parsePacksCsv;
exports.mergePacks = mergePacks;
function round2(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }
function round4(n) { return Math.round((n + Number.EPSILON) * 10000) / 10000; }
/** Whole, non-negative number or an error. Fractional base units must never reach the database. */
function wholeNumber(value, label) {
    const n = typeof value === 'string' && value.trim() === '' ? 0 : Number(value ?? 0);
    if (!Number.isFinite(n) || !Number.isInteger(n))
        throw new Error(`${label} must be a whole number`);
    if (n < 0)
        throw new Error(`${label} cannot be negative`);
    if (n > 10000000)
        throw new Error(`${label} is too large`);
    return n;
}
function toBaseUnits(packQty, unitsPerPack, loose = 0) {
    if (!Number.isInteger(unitsPerPack) || unitsPerPack < 1)
        throw new Error('Units per pack must be a whole number');
    return wholeNumber(packQty, 'Pack quantity') * unitsPerPack + wholeNumber(loose, 'Loose units');
}
function splitUnits(units, unitsPerPack) {
    const abs = Math.abs(units);
    const packs = Math.floor(abs / unitsPerPack);
    return { packs, loose: abs - packs * unitsPerPack };
}
function plural(name, n) {
    if (n === 1)
        return name;
    if (/(s|x|z|ch|sh)$/i.test(name))
        return `${name}es`;
    if (/[^aeiou]y$/i.test(name))
        return `${name.slice(0, -1)}ies`;
    return `${name}s`;
}
/** "Case of 12". A name that already carries its size ("12-pack") is left alone. */
function packLabel(pack) {
    return new RegExp(`(^|\\D)${pack.units_per_pack}(\\D|$)`).test(pack.name) ? pack.name : `${pack.name} of ${pack.units_per_pack}`;
}
function defaultPack(packs) {
    if (!packs || !packs.length)
        return null;
    return packs.find((p) => !!p.is_default_receiving) ?? null;
}
/** "36 units (3 cases, 0 loose)" with the default receiving pack, plain "36 units" without one. */
function formatStock(units, pack) {
    const base = `${units} ${plural('unit', Math.abs(units))}`;
    if (!pack || !(pack.units_per_pack >= 2))
        return base;
    const s = splitUnits(units, pack.units_per_pack);
    return `${base} (${units < 0 ? 'minus ' : ''}${s.packs} ${plural(pack.name.toLowerCase(), s.packs)}, ${s.loose} loose)`;
}
/** "Carton of 10, Master case of 500" for product lists. */
function packStructure(packs) {
    return [...packs].sort((a, b) => a.units_per_pack - b.units_per_pack).map(packLabel).join(', ');
}
function unitCostFromPack(packCost, unitsPerPack) {
    return round4(packCost / unitsPerPack);
}
/** Whole packs needed to cover a unit quantity, rounded up. */
function packsToOrder(units, unitsPerPack) {
    return units <= 0 ? 0 : Math.ceil(units / unitsPerPack);
}
function costChangePercent(oldCost, newCost) {
    if (!(oldCost > 0))
        return null;
    return round2(((newCost - oldCost) / oldCost) * 100);
}
function costChangeFlagged(oldCost, newCost, thresholdPercent) {
    const pct = costChangePercent(oldCost, newCost);
    return pct != null && Math.abs(pct) > thresholdPercent;
}
function packPrice(pack, unitPrice) {
    return pack.price != null ? round2(Number(pack.price)) : round2(unitPrice * pack.units_per_pack);
}
/** What one checkout line of `packQty` packs stores. qty is base units, line_total is exact, unit_price is derived. */
function packLine(pack, unitPrice, packQty, priceOverride) {
    const each = priceOverride ?? packPrice(pack, unitPrice);
    const qty = packQty * pack.units_per_pack;
    const line_total = round2(each * packQty);
    return { qty, unit_price: line_total / qty, line_total, pack_uid: pack.uid, pack_name: pack.name, pack_qty: packQty, units_per_pack: pack.units_per_pack };
}
/** Best quantity-break unit price for loose units. Never raises the price, never used on a pack line. */
function breakPrice(unitPrice, qty, breaks) {
    let best = unitPrice;
    for (const b of breaks ?? [])
        if (qty >= b.min_qty && b.unit_price < best)
            best = b.unit_price;
    return best;
}
function validatePacks(packs, productBarcode) {
    const errors = [];
    const byUid = new Map(packs.map((p) => [p.uid, p]));
    const codes = new Set();
    const names = new Set();
    let defaults = 0;
    for (const p of packs) {
        const label = p.name?.trim() || 'Pack';
        if (!p.name?.trim())
            errors.push('Every pack needs a name');
        if (!Number.isInteger(p.units_per_pack) || p.units_per_pack < 2)
            errors.push(`${label}: units per pack must be a whole number of 2 or more`);
        const key = label.toLowerCase();
        if (names.has(key))
            errors.push(`${label}: that name is used twice`);
        names.add(key);
        const code = (p.barcode ?? '').trim();
        if (code) {
            if (productBarcode && code === productBarcode)
                errors.push(`${label}: the pack barcode cannot be the same as the item barcode`);
            if (codes.has(code))
                errors.push(`${label}: that barcode is used by another pack of this item`);
            codes.add(code);
        }
        for (const [k, v] of [['cost', p.cost], ['price', p.price]]) {
            if (v != null && (!Number.isFinite(Number(v)) || Number(v) < 0))
                errors.push(`${label}: ${k} must be zero or more`);
        }
        if (p.is_default_receiving)
            defaults++;
        if (p.inner_pack_uid) {
            const inner = byUid.get(p.inner_pack_uid);
            if (!inner || inner === p)
                errors.push(`${label}: the pack inside it was not found`);
            else if (!Number.isInteger(p.inner_qty) || p.inner_qty < 1 || inner.units_per_pack * p.inner_qty !== p.units_per_pack) {
                errors.push(`${label}: ${p.inner_qty} x ${packLabel(inner)} is ${inner.units_per_pack * Number(p.inner_qty)} units, not ${p.units_per_pack}`);
            }
        }
    }
    if (defaults > 1)
        errors.push('Only one pack can be the default for receiving');
    return errors;
}
function parseCsvLine(line) {
    const out = [];
    let cur = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quoted) {
            if (c === '"' && line[i + 1] === '"') {
                cur += '"';
                i++;
            }
            else if (c === '"')
                quoted = false;
            else
                cur += c;
        }
        else if (c === '"')
            quoted = true;
        else if (c === ',') {
            out.push(cur);
            cur = '';
        }
        else
            cur += c;
    }
    out.push(cur);
    return out.map((s) => s.trim());
}
exports.PACK_CSV_HEADER = 'item_barcode,pack_name,units_per_pack,pack_barcode,cost,price,default_receiving,sellable';
/** Bulk pack import. Bad rows are reported with their line number; good rows are returned for saving. */
function parsePacksCsv(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
    const errors = [], rows = [];
    if (lines.length < 2)
        return { rows, errors: ['No data rows'] };
    const head = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
    const missing = ['item_barcode', 'pack_name', 'units_per_pack'].filter((h) => !head.includes(h));
    if (missing.length)
        return { rows, errors: [`Missing columns: ${missing.join(', ')}`] };
    const yes = (s) => /^(1|y|yes|true)$/i.test(s);
    lines.slice(1).forEach((line, i) => {
        const cells = parseCsvLine(line);
        const get = (h) => (head.includes(h) ? cells[head.indexOf(h)] ?? '' : '');
        const units = Number(get('units_per_pack'));
        const money = (h) => (get(h) === '' ? null : Number(get(h).replace('$', '')));
        const row = {
            item_barcode: get('item_barcode'), name: get('pack_name'), units_per_pack: units, barcode: get('pack_barcode') || null,
            cost: money('cost'), price: money('price'), is_default_receiving: yes(get('default_receiving')),
            is_sellable: get('sellable') === '' ? true : yes(get('sellable')),
        };
        const bad = !row.item_barcode ? ['item_barcode is empty'] : validatePacks([{ uid: 'x', ...row }], row.item_barcode);
        if (bad.length)
            errors.push(`Line ${i + 2}: ${bad.join('; ')}`);
        else
            rows.push(row);
    });
    return { rows, errors };
}
/** Merges imported rows into an item's packs by name, so importing twice updates them instead of duplicating them. */
function mergePacks(existing, rows) {
    const merged = existing.map((p) => ({ ...p }));
    for (const r of rows) {
        const { item_barcode: _barcode, ...pack } = r;
        if (pack.is_default_receiving)
            for (const m of merged)
                m.is_default_receiving = false;
        const at = merged.findIndex((m) => m.name.toLowerCase() === pack.name.toLowerCase());
        if (at >= 0)
            merged[at] = { ...merged[at], ...pack };
        else
            merged.push(pack);
    }
    return merged;
}
}
};
var cache = {};
function load(name) {
  var key = name.replace(/^\.\//, '');
  if (!cache[key]) { cache[key] = {}; defs[key](cache[key], load); }
  return cache[key];
}
var core = {};
Object.keys(defs).forEach(function (k) { var m = load(k); Object.keys(m).forEach(function (n) { core[n] = m[n]; }); });
root.RackdCore = core;
})(typeof window !== 'undefined' ? window : globalThis);
