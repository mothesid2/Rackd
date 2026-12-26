// Generated from src/shared by scripts/build-core-browser.js. Do not edit.
(function (root) {
var defs = {
"contract": function (exports, require) {
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TABLES = exports.FUNCTIONS = void 0;
// Written by `npm run contract` from the cloud migrations. Do not edit. `npm run test:sql` fails when it is out of date.
exports.FUNCTIONS = {
    ta_account_delete: [],
    ta_account_set: ['p_employee', 'p_active'],
    ta_block: ['p_employee', 'p_blocked'],
    ta_can: ['p_key'],
    ta_categories: [],
    ta_channel_save: ['p_id', 'p_name', 'p_active'],
    ta_clock: ['p_action', 'p_event', 'p_employee', 'p_at', 'p_device_now', 'p_device', 'p_location', 'p_note', 'p_distance_m'],
    ta_device_remove: ['p_token'],
    ta_device_save: ['p_platform', 'p_token', 'p_p256dh', 'p_auth', 'p_old_token'],
    ta_dm_open: ['p_other'],
    ta_doc_add: ['p_employee', 'p_year', 'p_type', 'p_path'],
    ta_doc_log: [],
    ta_doc_open: ['p_id'],
    ta_doc_remove: ['p_id'],
    ta_docs: ['p_employee'],
    ta_entry_edit: ['p_uid', 'p_reason', 'p_clock_in', 'p_clock_out', 'p_employee', 'p_location', 'p_delete', 'p_breaks'],
    ta_feed: ['p_channel', 'p_before', 'p_parent', 'p_limit'],
    ta_feed_action: ['p_post', 'p_action', 'p_reason'],
    ta_feed_channels: [],
    ta_feed_mute: ['p_channel', 'p_muted'],
    ta_feed_post: ['p_channel', 'p_body', 'p_parent', 'p_photo', 'p_pin', 'p_ack', 'p_id'],
    ta_feed_reports: ['p_resolve'],
    ta_inbox: ['p_limit'],
    ta_inbox_read: ['p_id'],
    ta_inventory: ['p_location', 'p_search', 'p_category', 'p_level', 'p_limit', 'p_offset'],
    ta_invite: ['p_employee', 'p_email'],
    ta_me: [],
    ta_my_pay: [],
    ta_pay_save: ['p_employee', 'p_patch'],
    ta_people: [],
    ta_permission_keys: [],
    ta_permission_set: ['p_key', 'p_granted', 'p_role', 'p_employee'],
    ta_permissions: [],
    ta_photo_paths: ['p_posts'],
    ta_place_save: ['p_location', 'p_lat', 'p_lng'],
    ta_prefs: ['p_patch'],
    ta_punch_resolve: ['p_uid'],
    ta_require: ['p_key', 'p_role'],
    ta_retention_due: [],
    ta_role: [],
    ta_role_name: ['p_role'],
    ta_sales: ['p_from', 'p_to', 'p_location'],
    ta_schedule: ['p_start', 'p_end'],
    ta_settings_save: ['p_patch'],
    ta_shift_delete: ['p_uid'],
    ta_shift_save: ['p_uid', 'p_location', 'p_start', 'p_end', 'p_employee', 'p_role', 'p_notes'],
    ta_template_apply: ['p_uid', 'p_week'],
    ta_template_delete: ['p_uid'],
    ta_template_save: ['p_name', 'p_week'],
    ta_templates: [],
    ta_tenant: [],
    ta_time_edits: ['p_start', 'p_end'],
    ta_time_entries: ['p_start', 'p_end', 'p_employee', 'p_all'],
    ta_time_review: [],
    ta_trade_accept: ['p_trade', 'p_swap'],
    ta_trade_cancel: ['p_trade'],
    ta_trade_decide: ['p_trade', 'p_approve'],
    ta_trade_request: ['p_shift', 'p_target', 'p_note'],
    ta_uid: [],
};
exports.TABLES = {
    daily_sales_summary: ['business_date', 'created_at', 'location_id', 'payload', 'register_id', 'tenant_id', 'updated_at'],
    employee_permissions_cloud: ['cleared', 'employee_uid', 'is_granted', 'location_id', 'permission_key', 'tenant_id', 'uid', 'updated_at'],
    inventory_cloud: ['adjustment_reason', 'age_restricted', 'barcode', 'category', 'cloud_id', 'cost', 'created_at', 'id', 'is_active', 'location_id', 'name', 'price', 'product_id', 'quantity', 'register_id', 'reorder_point', 'sku', 'tenant_id', 'updated_at', 'vendor'],
    product_packs: ['barcode', 'cloud_id', 'cost', 'created_at', 'inner_pack_uid', 'inner_qty', 'is_active', 'is_default_receiving', 'is_sellable', 'name', 'price', 'product_barcode', 'sort_order', 'tenant_id', 'uid', 'units_per_pack', 'updated_at'],
    role_permissions: ['cloud_id', 'is_granted', 'permission_key', 'role', 'tenant_id', 'uid', 'updated_at'],
    staff_settings: ['alert_low_default', 'alert_zero_default', 'clock_skew_minutes', 'cloud_id', 'digest_hour', 'dms_enabled', 'doc_sharing', 'forgotten_after_hours', 'location_check', 'pay_period_anchor', 'pay_period_type', 'quiet_end', 'quiet_start', 'require_pin_at_pos', 'retention_years', 'show_estimated_pay', 'tenant_id', 'updated_at'],
    stock_movements_cloud: ['barcode', 'cloud_id', 'created_at', 'delta', 'location_id', 'movement_uid', 'pack_qty', 'pack_uid', 'product_id', 'reason', 'register_id', 'sku', 'tenant_id', 'updated_at'],
    time_breaks: ['cloud_id', 'created_at', 'deleted', 'end_at', 'entry_uid', 'location_id', 'register_id', 'start_at', 'tenant_id', 'uid', 'updated_at'],
    time_clock_cloud: ['clock_in', 'clock_out', 'cloud_id', 'created_at', 'deleted', 'device_id', 'edited_at', 'employee_name', 'employee_uid', 'flags', 'location_id', 'notes', 'register_id', 'source', 'tenant_id', 'uid', 'updated_at'],
    time_entry_edits: ['edited_at', 'edited_by', 'edited_by_name', 'employee_uid', 'entry_uid', 'location_id', 'new_value', 'old_value', 'reason', 'register_id', 'tenant_id', 'uid'],
};
},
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
},
"pay": function (exports, require) {
"use strict";
// Hours and estimated gross pay. Pure functions shared by the register, both portals and the staff app.
// Times come in as instants (ISO text); days are calendar days in the business time zone, so a shift across midnight or
// across a clock change lands on the right days with its real length. Tax and withholding are never calculated.
Object.defineProperty(exports, "__esModule", { value: true });
exports.PAY_DISCLAIMER = void 0;
exports.addDays = addDays;
exports.dayOfWeek = dayOfWeek;
exports.localDate = localDate;
exports.localTime = localTime;
exports.zonedToUtc = zonedToUtc;
exports.payPeriod = payPeriod;
exports.shiftPeriod = shiftPeriod;
exports.monthPeriod = monthPeriod;
exports.workWeekStart = workWeekStart;
exports.fetchRange = fetchRange;
exports.workedByDay = workedByDay;
exports.summarize = summarize;
exports.formatHours = formatHours;
exports.decimalHours = decimalHours;
exports.csv = csv;
exports.hoursCsv = hoursCsv;
exports.PAY_DISCLAIMER = 'These figures are estimates for your information. They are not payroll, a pay stub, or tax advice. Rackd is not a payroll provider or a tax adviser.';
const DAY = 86400000, HOUR = 3600000;
function addDays(date, n) {
    return new Date(Date.parse(date + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
}
function dayOfWeek(date) { return new Date(date + 'T00:00:00Z').getUTCDay(); }
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY); }
const formats = new Map();
function wallClock(ms, tz) {
    let f = formats.get(tz);
    if (!f) {
        f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
        formats.set(tz, f);
    }
    const p = {};
    for (const x of f.formatToParts(ms))
        p[x.type] = x.value;
    const date = `${p.year}-${p.month}-${p.day}`, time = `${p.hour}:${p.minute}`;
    return { date, time, asUtc: Date.parse(`${date}T${time}:${p.second}Z`) };
}
function localDate(at, tz) { return wallClock(new Date(at).getTime(), tz).date; }
/** HH:MM on a 24 hour clock, for input fields. */
function localTime(at, tz) { return wallClock(new Date(at).getTime(), tz).time; }
/** The instant of a wall clock time. A time skipped by the spring change moves forward; a repeated one means the first. */
function zonedToUtc(date, time, tz) {
    const want = Date.parse(`${date}T${time.length === 5 ? time + ':00' : time}Z`);
    const offsets = [want - DAY, want + DAY].map((ms) => wallClock(ms, tz).asUtc - Math.floor(ms / 1000) * 1000);
    const hits = offsets.map((o) => want - o).filter((ms) => wallClock(ms, tz).asUtc === want);
    return hits.length ? Math.min(...hits) : want - offsets[0];
}
/** The pay period that holds a date. Semimonthly is the 1st to 15th and the 16th to month end; monthly starts on the anchor's day (28 at most). */
function payPeriod(date, type, anchor) {
    if (type === 'weekly' || type === 'biweekly') {
        const len = type === 'weekly' ? 7 : 14;
        const start = addDays(anchor, Math.floor(daysBetween(anchor, date) / len) * len);
        return { start, end: addDays(start, len) };
    }
    const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)) - 1, d = Number(date.slice(8, 10));
    const iso = (yy, mm, dd) => new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10);
    if (type === 'semimonthly')
        return d <= 15 ? { start: iso(y, m, 1), end: iso(y, m, 16) } : { start: iso(y, m, 16), end: iso(y, m + 1, 1) };
    const from = Math.min(28, Number(anchor.slice(8, 10)));
    const mm = d >= from ? m : m - 1;
    return { start: iso(y, mm, from), end: iso(y, mm + 1, from) };
}
function shiftPeriod(p, by, type, anchor) {
    return payPeriod(by < 0 ? addDays(p.start, -1) : p.end, type, anchor);
}
function monthPeriod(date) { return payPeriod(date, 'monthly', '2000-01-01'); }
/** The work week starts on the weekday the pay period starts on, or on Monday when pay periods are not whole weeks. */
function workWeekStart(date, type, anchor) {
    const first = type === 'weekly' || type === 'biweekly' ? dayOfWeek(anchor) : 1;
    return addDays(date, -((dayOfWeek(date) - first + 7) % 7));
}
/** Entries needed to work a period out: weekly overtime looks back to the start of the period's first week. */
function fetchRange(p, tz, type, anchor) {
    return { from: new Date(zonedToUtc(workWeekStart(p.start, type, anchor), '00:00', tz)).toISOString(), to: new Date(zonedToUtc(p.end, '00:00', tz)).toISOString() };
}
/** Worked time per local day, breaks taken out. An open entry counts up to now. */
function workedByDay(e, tz, now = Date.now()) {
    const from = Date.parse(e.clock_in), to = e.clock_out ? Date.parse(e.clock_out) : Math.max(now, from);
    let parts = [[from, to]];
    for (const b of e.breaks ?? []) {
        const s = Date.parse(b.start), t = b.end ? Date.parse(b.end) : to;
        parts = parts.flatMap(([a, z]) => [[a, Math.min(z, s)], [Math.max(a, t), z]]).filter(([a, z]) => z > a);
    }
    const out = new Map();
    for (const [a, z] of parts) {
        let at = a;
        while (at < z) {
            const date = localDate(at, tz), next = Math.min(z, zonedToUtc(addDays(date, 1), '00:00', tz));
            out.set(date, (out.get(date) ?? 0) + next - at);
            at = next;
        }
    }
    return [...out].map(([date, ms]) => ({ date, ms }));
}
function summarize(entries, period, rules, now = Date.now()) {
    const byDate = new Map();
    for (const e of entries)
        for (const d of workedByDay(e, rules.tz, now))
            byDate.set(d.date, (byDate.get(d.date) ?? 0) + d.ms);
    const days = [];
    let week = '', inWeek = 0;
    for (const date of [...byDate.keys()].sort()) {
        const ms = byDate.get(date), w = workWeekStart(date, rules.type, rules.anchor);
        if (w !== week) {
            week = w;
            inWeek = 0;
        }
        inWeek += ms;
        const over = rules.overtime === 'daily_over_8' ? ms - 8 * HOUR : rules.overtime === 'weekly_over_40' ? Math.min(ms, inWeek - 40 * HOUR) : 0;
        if (date >= period.start && date < period.end)
            days.push({ date, ms, overtimeMs: Math.max(0, over) });
    }
    const ms = days.reduce((s, d) => s + d.ms, 0), overtimeMs = days.reduce((s, d) => s + d.overtimeMs, 0), regularMs = ms - overtimeMs;
    if (rules.rateCents == null)
        return { days, ms, regularMs, overtimeMs, grossCents: null, deductions: [], netCents: null };
    const grossCents = Math.round(((regularMs + overtimeMs * 1.5) / HOUR) * rules.rateCents);
    const deductions = (grossCents > 0 ? rules.deductions ?? [] : []).map((d) => ({ name: d.name, cents: Math.round(d.kind === 'percent' ? (grossCents * d.amount) / 100 : d.amount * 100) }));
    return { days, ms, regularMs, overtimeMs, grossCents, deductions, netCents: Math.max(0, grossCents - deductions.reduce((s, d) => s + d.cents, 0)) };
}
function formatHours(ms) {
    const min = Math.round(ms / 60000);
    return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}
function decimalHours(ms) { return (ms / HOUR).toFixed(2); }
function csv(rows) {
    const cell = (v) => {
        let s = v == null ? '' : String(v);
        if (typeof v === 'string' && /^[=+\-@\t]/.test(s))
            s = "'" + s; // a name must not run as a spreadsheet formula
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
/** One row per person and day, then a total row per person. Rates and pay appear only when the caller was given them. */
function hoursCsv(people, period, now = Date.now()) {
    const pay = people.some((p) => p.rules.rateCents != null);
    const rows = [['Employee', 'Date', 'Hours', 'Regular hours', 'Overtime hours', ...(pay ? ['Hourly rate', 'Estimated gross pay'] : []), 'Open entry']];
    for (const p of people) {
        const s = summarize(p.entries, period, p.rules, now), open = p.entries.some((e) => !e.clock_out) ? 'yes' : '';
        for (const d of s.days)
            rows.push([p.name, d.date, decimalHours(d.ms), decimalHours(d.ms - d.overtimeMs), decimalHours(d.overtimeMs), ...(pay ? [null, null] : []), null]);
        rows.push([p.name, `Total ${period.start} to ${addDays(period.end, -1)}`, decimalHours(s.ms), decimalHours(s.regularMs), decimalHours(s.overtimeMs),
            ...(pay ? [p.rules.rateCents == null ? null : (p.rules.rateCents / 100).toFixed(2), s.grossCents == null ? null : (s.grossCents / 100).toFixed(2)] : []), open]);
    }
    return csv(rows);
}
},
"permissions": function (exports, require) {
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TEAM_PERMISSIONS = void 0;
exports.resolvePermission = resolvePermission;
const p = (key, label, manager_default, sensitive, managers_only) => ({ key, label, manager_default, sensitive, managers_only });
/** sensitive: only an owner can hand it out. managers_only: an employee can never hold it. */
exports.TEAM_PERMISSIONS = [
    p('view_pay_rates', 'See pay rates and worker type', false, true, true),
    p('edit_pay_rates', 'Change pay rates', false, true, true),
    p('view_tax_documents', 'See tax documents', false, true, true),
    p('view_costs', 'See item costs', false, true, false),
    p('clock_others', 'Clock other people in and out', true, false, false),
    p('edit_time_entries', 'Edit time entries', true, false, true),
    p('view_inventory', 'See inventory and stock alerts', true, false, false),
    p('view_sales_audit', 'See the sales audit', true, false, false),
    p('post_to_feed', 'Post announcements and pin posts', true, false, false),
    p('manage_schedule', 'Build the schedule', true, false, false),
    p('approve_shift_trades', 'Approve shift trades', true, false, false),
    p('run_inventory_count', 'Enter inventory counts', true, false, true),
    p('approve_count', 'Update inventory from a count', true, false, true),
    p('view_variance', 'See count results', true, false, true),
    p('view_shrink', 'See the shrink counter', true, false, true),
];
/** One person's answer wins, then their role's, then the default. Owners hold everything. */
function resolvePermission(key, role, own, byRole) {
    if (!role)
        return false;
    if (role === 'owner')
        return true;
    const k = exports.TEAM_PERMISSIONS.find((x) => x.key === key);
    if (!k || (k.managers_only && role !== 'manager'))
        return false;
    return own ?? byRole ?? (role === 'manager' && k.manager_default);
}
},
"sales": function (exports, require) {
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOTAL_KEYS = void 0;
exports.addTotals = addTotals;
exports.zDifferences = zDifferences;
exports.combineSales = combineSales;
exports.TOTAL_KEYS = ['gross', 'discounts', 'net', 'tax', 'total', 'cash', 'card', 'split', 'online', 'count'];
const cents = (n) => Math.round(n * 100) / 100;
function addTotals(list) {
    const out = Object.fromEntries(exports.TOTAL_KEYS.map((k) => [k, 0]));
    for (const t of list)
        for (const k of exports.TOTAL_KEYS)
            out[k] = cents(out[k] + (t[k] || 0));
    return out;
}
/** Fields where a printed Z report and the sales on file disagree. Store-wide Z reports count split and online money differently. */
function zDifferences(z) {
    return exports.TOTAL_KEYS.filter((k) => z.covers === 'register' || !['card', 'split', 'online'].includes(k)).filter((k) => Math.abs((z.printed[k] || 0) - (z.on_file[k] || 0)) >= 0.005).map((k) => ({ key: k, printed: z.printed[k], on_file: z.on_file[k] }));
}
function combineSales(rows) {
    const sum = (f, key, add) => {
        const m = new Map();
        for (const r of rows)
            for (const x of f(r.payload)) {
                const k = key(x), old = m.get(k);
                m.set(k, old ? add(old, x) : { ...x });
            }
        return [...m.values()];
    };
    const pair = (f) => rows.reduce((a, r) => ({ count: a.count + f(r.payload).count, amount: cents(a.amount + f(r.payload).amount) }), { count: 0, amount: 0 });
    const totals = addTotals(rows.map((r) => r.payload.totals));
    const zs = rows.flatMap((r) => r.payload.z.map((z) => ({ ...z, register_id: r.register_id })));
    // A store-wide Z covers registers this one cannot see, so its printed figures are checked against every register's window.
    const registers = new Set(rows.map((r) => r.register_id)).size;
    return {
        totals, avg_ticket: totals.count ? cents(totals.total / totals.count) : 0,
        refunds: pair((p) => p.refunds), voids: pair((p) => p.voids), cash_drops: pair((p) => p.cash_drops), no_sales: rows.reduce((s, r) => s + r.payload.no_sales, 0),
        by_category: sum((p) => p.by_category, (c) => c.category, (a, b) => ({ category: a.category, qty: a.qty + b.qty, revenue: cents(a.revenue + b.revenue) })).sort((a, b) => b.revenue - a.revenue),
        by_hour: sum((p) => p.by_hour, (h) => String(h.hour), (a, b) => ({ hour: a.hour, count: a.count + b.count, revenue: cents(a.revenue + b.revenue) })).sort((a, b) => a.hour - b.hour),
        events: rows.flatMap((r) => r.payload.events.map((e) => ({ ...e, register_id: r.register_id }))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
        z: zs.map((z) => ({ ...z, comparable: z.covers === 'register' || registers === 1, differences: z.covers === 'register' || registers === 1 ? zDifferences(z) : [] })),
        synced_at: rows.length ? rows.map((r) => r.synced_at).sort()[0] : null, // the register that has waited longest
    };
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
