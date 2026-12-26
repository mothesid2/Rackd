// Generated from src/shared by scripts/build-core-browser.js. Do not edit.
(function (root) {
var defs = {
"contract": function (exports, require) {
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TABLES = exports.FUNCTIONS = void 0;
// Written by `npm run contract` from the cloud migrations. Do not edit. `npm run test:sql` fails when it is out of date.
exports.FUNCTIONS = {
    ct_add_item: ['p_session', 'p_item', 'p_barcode', 'p_name'],
    ct_answer: ['p_session', 'p_answers', 'p_device'],
    ct_cancel: ['p_session'],
    ct_entry: ['p_session', 'p_entries', 'p_device'],
    ct_generate: ['p_session', 'p_location', 'p_category', 'p_options'],
    ct_results: ['p_session'],
    ct_session: ['p_session'],
    ct_sessions: ['p_location', 'p_limit'],
    ct_settings_save: ['p_thresholds', 'p_reasons'],
    ct_shrink: ['p_from', 'p_to', 'p_location'],
    ct_submit: ['p_session'],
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
    count_adjustments: ['barcode', 'category', 'cloud_id', 'counted_at', 'counted_units', 'created_at', 'delta_units', 'item_name', 'location_id', 'note', 'posted_at', 'posted_by', 'posted_by_name', 'product_id', 'reason_code', 'register_id', 'session_uid', 'source', 'tenant_id', 'uid', 'unit_cost', 'unit_price', 'updated_at', 'vendor'],
    count_entries: ['cloud_id', 'counted_base_units', 'created_at', 'device_id', 'entered_at', 'entered_by', 'entered_by_name', 'entry_type', 'item_uid', 'location_id', 'register_id', 'session_uid', 'source', 'tenant_id', 'uid', 'updated_at'],
    count_reviews: ['answer', 'answered_at', 'answered_by', 'answered_by_name', 'cloud_id', 'counted', 'created_at', 'delta', 'device_id', 'expected', 'item_uid', 'location_id', 'note', 'reason_code', 'register_id', 'session_uid', 'source', 'tenant_id', 'uid', 'updated_at'],
    count_session_items: ['barcode', 'category', 'cloud_id', 'created_at', 'expected_base_units_at_snapshot', 'item_name', 'location_id', 'pack_name', 'pack_units', 'placeholder', 'product_id', 'register_id', 'session_uid', 'snapshot_at', 'sort_index', 'tenant_id', 'uid', 'unit_cost_snapshot', 'unit_price_snapshot', 'updated_at', 'vendor', 'write_in'],
    count_sessions: ['approved_at', 'approved_by', 'approved_by_name', 'category_name', 'category_uid', 'cloud_id', 'created_at', 'generated_at', 'generated_by', 'generated_by_name', 'location_id', 'options', 'register_id', 'snapshot_register', 'snapshot_taken_at', 'status', 'tenant_id', 'uid', 'updated_at'],
    count_settings: ['cloud_id', 'created_at', 'reasons', 'tenant_id', 'thresholds', 'updated_at'],
    daily_sales_summary: ['business_date', 'cloud_id', 'created_at', 'location_id', 'payload', 'register_id', 'tenant_id', 'updated_at'],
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
"counts": function (exports, require) {
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.packAndLoose = exports.byImpact = exports.needsAnswer = exports.reasonLabel = exports.STOCK_REASONS = exports.COUNT_REASONS = exports.shortId = exports.COUNT_LINK = void 0;
exports.countFromCode = countFromCode;
exports.chooseItems = chooseItems;
exports.byVendor = byVendor;
exports.compareCount = compareCount;
exports.countTotals = countTotals;
exports.summarizeShrink = summarizeShrink;
exports.shrinkRange = shrinkRange;
exports.shrinkBefore = shrinkBefore;
exports.overLimit = overLimit;
exports.shrinkCsv = shrinkCsv;
exports.COUNT_LINK = 'https://staff.r4ckd.net/counts/';
/** The count in a scanned code or typed link. Null when it is something else, such as an item's barcode. */
function countFromCode(code) {
    return /\/counts\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i.exec(code)?.[1].toLowerCase() ?? null;
}
const shortId = (uid) => uid.slice(0, 8).toUpperCase();
exports.shortId = shortId;
exports.COUNT_REASONS = [
    ['count_correction', 'Count correction'], ['miscount', 'Miscount corrected'], ['shrink_unexplained', 'Shrink, unexplained'], ['damaged_expired', 'Damaged or expired'],
    ['suspected_theft', 'Suspected theft'], ['vendor_short', 'Vendor short shipment'], ['data_entry', 'Data entry error'], ['transfer_not_recorded', 'Transfer not recorded'],
];
/** Reasons on a manual stock change that count as shrink. A change without one of these is not in the shrink counter. */
exports.STOCK_REASONS = [['damaged', 'Damaged'], ['expired', 'Expired'], ['theft', 'Theft'], ['write_off', 'Write-off'], ['vendor_shortage', 'Vendor shortage']];
const reasonLabel = (code) => [...exports.COUNT_REASONS, ...exports.STOCK_REASONS].find((r) => r[0] === code)?.[1] ?? (code || 'Count correction');
exports.reasonLabel = reasonLabel;
const fold = (s) => s.trim().toLowerCase();
/** What goes on a sheet, in printed order: vendor, then name, items without a vendor last. */
function chooseItems(items, o, now = Date.now(), random = Math.random) {
    let list = [...items];
    if (o.which === 'in_stock')
        list = list.filter((i) => i.on_hand > 0);
    if (o.which === 'not_counted') {
        const since = now - Math.max(1, o.days ?? 30) * 86400000;
        list = list.filter((i) => !i.last_counted_at || Date.parse(i.last_counted_at) < since);
    }
    if (o.which === 'random') {
        for (let i = list.length - 1; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [list[i], list[j]] = [list[j], list[i]];
        }
        list = list.slice(0, Math.max(1, o.sample ?? 20));
    }
    const by = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return list.sort((a, b) => Number(!a.vendor?.trim()) - Number(!b.vendor?.trim()) || by(fold(a.vendor ?? ''), fold(b.vendor ?? '')) || by(fold(a.name), fold(b.name)));
}
/** Neighbours with the same vendor become one table. */
function byVendor(items) {
    const out = [];
    for (const i of items) {
        const name = i.vendor?.trim() || null, last = out[out.length - 1];
        if (last && fold(last.name ?? '') === fold(name ?? ''))
            last.items.push(i);
        else
            out.push({ name, items: [i] });
    }
    return out;
}
const cents = (n) => Math.round(n * 100) / 100 + 0;
/** A recount replaces the count. Expected is the snapshot plus every stock change up to the moment this item was counted. */
function compareCount(snapshot, movedBeforeCount, count, recount) {
    const counted = recount ?? count;
    if (counted == null)
        return null;
    const expected = snapshot + movedBeforeCount;
    return { expected, counted, difference: counted - expected };
}
const needsAnswer = (r) => r.difference !== 0 && !r.answer && !r.superseded;
exports.needsAnswer = needsAnswer;
/** Largest dollar difference at cost first. */
const byImpact = (list) => [...list].sort((a, b) => Math.abs(b.difference * b.unit_cost) - Math.abs(a.difference * a.unit_cost) || Math.abs(b.difference * b.unit_price) - Math.abs(a.difference * a.unit_price) || Math.abs(b.difference) - Math.abs(a.difference) || a.name.localeCompare(b.name));
exports.byImpact = byImpact;
function countTotals(list) {
    const t = { items: list.length, off: 0, counted: 0, expected: 0, net: 0, short: 0, over: 0, net_cost: 0, short_cost: 0, over_cost: 0, net_retail: 0 };
    for (const r of list) {
        t.counted += r.counted;
        t.expected += r.expected;
        t.net += r.difference;
        if (r.difference)
            t.off++;
        if (r.difference < 0) {
            t.short -= r.difference;
            t.short_cost -= r.difference * r.unit_cost;
        }
        else {
            t.over += r.difference;
            t.over_cost += r.difference * r.unit_cost;
        }
        t.net_cost += r.difference * r.unit_cost;
        t.net_retail += r.difference * r.unit_price;
    }
    for (const k of ['net_cost', 'short_cost', 'over_cost', 'net_retail'])
        t[k] = cents(t[k]);
    return t;
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Percent of sales, null without sales. */
const share = (cost, sales) => (sales > 0 ? Math.round((cost / sales) * 10000) / 100 : null);
/** Shrink is what was lost: shortages minus overages. from and to are dates in the store's time zone, to is not included. */
function summarizeShrink(lines, sales, from, to, tz) {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
    const inRange = lines.flatMap((l) => { const p = Object.fromEntries(f.formatToParts(new Date(l.at)).map((x) => [x.type, x.value])), date = `${p.year}-${p.month}-${p.day}`; return date >= from && date < to ? [{ ...l, date, hour: Number(p.hour) }] : []; });
    const sold = sales.filter((s) => s.date >= from && s.date < to), total = sold.reduce((a, s) => a + s.net, 0), bySale = new Map();
    for (const s of sold)
        for (const c of s.by_category)
            bySale.set(fold(c.category), (bySale.get(fold(c.category)) ?? 0) + c.revenue);
    const group = (key, base = () => total) => {
        const m = new Map();
        for (const l of inRange) {
            const k = key(l), g = m.get(k) ?? { units: 0, cost: 0 };
            g.units -= l.delta;
            g.cost -= l.delta * l.unit_cost;
            m.set(k, g);
        }
        return [...m].map(([k, g]) => ({ key: k, units: g.units + 0, cost: cents(g.cost), percent: share(g.cost, base(k)) })).sort((a, b) => b.cost - a.cost || b.units - a.units || a.key.localeCompare(b.key));
    };
    const o = { units: 0, cost: 0, retail: 0, short_units: 0, short_cost: 0, over_units: 0, over_cost: 0 };
    for (const l of inRange) {
        o.units -= l.delta;
        o.cost -= l.delta * l.unit_cost;
        o.retail -= l.delta * l.unit_price;
        if (l.delta < 0) {
            o.short_units -= l.delta;
            o.short_cost -= l.delta * l.unit_cost;
        }
        else {
            o.over_units += l.delta;
            o.over_cost += l.delta * l.unit_cost;
        }
    }
    const cost = cents(o.cost);
    return {
        units: o.units + 0, cost, retail: cents(o.retail), short_units: o.short_units, short_cost: cents(o.short_cost), over_units: o.over_units, over_cost: cents(o.over_cost), sales: cents(total), percent: share(o.cost, total),
        category: group((l) => l.category?.trim() || 'Uncategorized', (k) => bySale.get(fold(k)) ?? 0), vendor: group((l) => l.vendor?.trim() || 'Unassigned'), reason: group((l) => (0, exports.reasonLabel)(l.reason_code)),
        weekday: group((l) => DAYS[new Date(`${l.date}T12:00:00Z`).getUTCDay()]).sort((a, b) => DAYS.indexOf(a.key) - DAYS.indexOf(b.key)), shift: group((l) => (l.hour < 12 ? 'Morning' : l.hour < 17 ? 'Afternoon' : 'Evening')),
        items: group((l) => l.name).filter((g) => g.cost > 0 || g.units > 0).slice(0, 10),
    };
}
/** Start and end (not included) of a period, and of the one before it for the trend. */
function shrinkRange(period, today) {
    const d = new Date(`${today}T00:00:00Z`), iso = (x) => x.toISOString().slice(0, 10), add = (x, n) => new Date(x.getTime() + n * 86400000), y = d.getUTCFullYear(), m = d.getUTCMonth(), end = iso(add(d, 1));
    if (period === 'today')
        return { from: today, to: end, before: iso(add(d, -1)) };
    if (period === 'week') {
        const s = add(d, -((d.getUTCDay() + 6) % 7));
        return { from: iso(s), to: end, before: iso(add(s, -7)) };
    }
    if (period === 'month')
        return { from: iso(new Date(Date.UTC(y, m, 1))), to: end, before: iso(new Date(Date.UTC(y, m - 1, 1))) };
    return { from: `${y}-01-01`, to: end, before: `${y - 1}-01-01` };
}
/** The same number of days at the start of the period before, so a month so far is compared with the same part of last month. */
function shrinkBefore(r) {
    const ms = Date.parse(r.to) - Date.parse(r.from), to = new Date(Date.parse(r.before) + ms).toISOString().slice(0, 10);
    return { from: r.before, to: to < r.from ? to : r.from };
}
/** Categories whose shrink is over the owner's limit (percent of that category's sales). */
function overLimit(s, thresholds) {
    const limits = new Map(Object.entries(thresholds).map(([k, v]) => [fold(k), v]));
    return s.category.flatMap((g) => { const limit = limits.get(fold(g.key)); return limit != null && g.percent != null && g.percent > limit ? [{ ...g, limit }] : []; });
}
/** Whole packs and loose units, for the two entry fields. */
const packAndLoose = (units, per) => (units == null ? { packs: null, loose: null } : { packs: Math.floor(units / per), loose: units % per });
exports.packAndLoose = packAndLoose;
const cell = (v) => { const s = String(v ?? ''); return /^[=+\-@\t]/.test(s) && typeof v !== 'number' ? `"'${s.replace(/"/g, '""')}"` : /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function shrinkCsv(s, from, lastDay) {
    const rows = [['Shrink', `${from} to ${lastDay}`], [], ['', 'Units', 'Cost', 'Percent of sales'], ['Net shrink', s.units, s.cost, s.percent], ['Shortages', s.short_units, s.short_cost, null], ['Overages', s.over_units, s.over_cost, null], ['Sales', null, s.sales, null]];
    for (const [title, list] of [['Category', s.category], ['Vendor', s.vendor], ['Reason', s.reason], ['Day of week', s.weekday], ['Time of day', s.shift], ['Top items', s.items]]) {
        rows.push([], [title, 'Units', 'Cost', 'Percent of sales']);
        for (const g of list)
            rows.push([g.key, g.units, g.cost, g.percent]);
    }
    return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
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
"qr": function (exports, require) {
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QR_MAX = exports.QR_SIZE = void 0;
exports.qrMatrix = qrMatrix;
// QR code for a count sheet link. One size only: version 5, error correction M, byte mode, up to 84 characters.
// Version 5-M holds 86 data bytes in two blocks, each followed by 24 error correction bytes.
exports.QR_SIZE = 37;
exports.QR_MAX = 84;
const DATA = 86, BLOCKS = 2, EC = 24;
function gmul(a, b) {
    let r = 0;
    for (let i = 7; i >= 0; i--) {
        r = (r << 1) ^ ((r >>> 7) * 0x11d);
        r ^= ((b >>> i) & 1) * a;
    }
    return r & 0xff;
}
function divisor(degree) {
    const out = Array.from({ length: degree }, (_, i) => (i === degree - 1 ? 1 : 0));
    let root = 1;
    for (let i = 0; i < degree; i++) {
        for (let j = 0; j < degree; j++) {
            out[j] = gmul(out[j], root);
            if (j + 1 < degree)
                out[j] ^= out[j + 1];
        }
        root = gmul(root, 2);
    }
    return out;
}
function remainder(data, div) {
    const out = div.map(() => 0);
    for (const b of data) {
        const f = b ^ out.shift();
        out.push(0);
        div.forEach((c, i) => { out[i] ^= gmul(c, f); });
    }
    return out;
}
const MASKS = [
    (x, y) => (x + y) % 2 === 0, (_x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];
/** Dark squares, rows top to bottom. */
function qrMatrix(text) {
    const bytes = Array.from(text, (c) => c.charCodeAt(0));
    if (bytes.length > exports.QR_MAX || bytes.some((b) => b > 127))
        throw new Error('QR text must be plain and at most 84 characters');
    const bits = [];
    const put = (v, n) => { for (let i = n - 1; i >= 0; i--)
        bits.push((v >>> i) & 1); };
    put(4, 4);
    put(bytes.length, 8);
    bytes.forEach((b) => put(b, 8));
    put(0, Math.min(4, DATA * 8 - bits.length));
    while (bits.length % 8)
        bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8)
        data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let pad = 0xec; data.length < DATA; pad ^= 0xec ^ 0x11)
        data.push(pad);
    const size = DATA / BLOCKS, div = divisor(EC), blocks = Array.from({ length: BLOCKS }, (_, i) => data.slice(i * size, (i + 1) * size)), ecs = blocks.map((b) => remainder(b, div)), all = [];
    for (let i = 0; i < size; i++)
        for (const b of blocks)
            all.push(b[i]);
    for (let i = 0; i < EC; i++)
        for (const e of ecs)
            all.push(e[i]);
    const m = Array.from({ length: exports.QR_SIZE }, () => Array(exports.QR_SIZE).fill(false)), fixed = m.map((r) => r.map(() => false));
    const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < exports.QR_SIZE && y < exports.QR_SIZE) {
        m[y][x] = v;
        fixed[y][x] = true;
    } };
    for (let i = 0; i < exports.QR_SIZE; i++) {
        set(6, i, i % 2 === 0);
        set(i, 6, i % 2 === 0);
    }
    for (const [cx, cy] of [[3, 3], [exports.QR_SIZE - 4, 3], [3, exports.QR_SIZE - 4]])
        for (let dy = -4; dy <= 4; dy++)
            for (let dx = -4; dx <= 4; dx++) {
                const d = Math.max(Math.abs(dx), Math.abs(dy));
                set(cx + dx, cy + dy, d !== 2 && d !== 4);
            }
    for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
            set(30 + dx, 30 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    const format = (mask) => {
        let rem = mask; // level M is 00
        for (let i = 0; i < 10; i++)
            rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
        const f = ((mask << 10) | rem) ^ 0x5412, bit = (i) => ((f >>> i) & 1) === 1;
        for (let i = 0; i <= 5; i++)
            set(8, i, bit(i));
        set(8, 7, bit(6));
        set(8, 8, bit(7));
        set(7, 8, bit(8));
        for (let i = 9; i < 15; i++)
            set(14 - i, 8, bit(i));
        for (let i = 0; i < 8; i++)
            set(exports.QR_SIZE - 1 - i, 8, bit(i));
        for (let i = 8; i < 15; i++)
            set(8, exports.QR_SIZE - 15 + i, bit(i));
        set(8, exports.QR_SIZE - 8, true);
    };
    format(0);
    let i = 0;
    for (let right = exports.QR_SIZE - 1; right >= 1; right -= 2) {
        if (right === 6)
            right = 5;
        for (let v = 0; v < exports.QR_SIZE; v++)
            for (let j = 0; j < 2; j++) {
                const x = right - j, y = ((right + 1) & 2) === 0 ? exports.QR_SIZE - 1 - v : v;
                if (!fixed[y][x] && i < all.length * 8) {
                    m[y][x] = ((all[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
                    i++;
                }
            }
    }
    const flip = (mask) => { for (let y = 0; y < exports.QR_SIZE; y++)
        for (let x = 0; x < exports.QR_SIZE; x++)
            if (!fixed[y][x] && MASKS[mask](x, y))
                m[y][x] = !m[y][x]; };
    let best = 0, low = Infinity;
    for (let k = 0; k < 8; k++) {
        flip(k);
        format(k);
        const p = penalty(m);
        if (p < low) {
            low = p;
            best = k;
        }
        flip(k);
    }
    flip(best);
    format(best);
    return m;
}
function penalty(m) {
    let p = 0, dark = 0;
    for (const g of [m, m[0].map((_, x) => m.map((r) => r[x]))])
        for (const row of g) {
            let run = 1;
            for (let x = 1; x <= row.length; x++) {
                if (row[x] === row[x - 1])
                    run++;
                else {
                    if (run >= 5)
                        p += run - 2;
                    run = 1;
                }
            }
            const s = row.map(Number).join('');
            for (let x = 0; x + 11 <= s.length; x++) {
                const w = s.slice(x, x + 11);
                if (w === '10111010000' || w === '00001011101')
                    p += 40;
            }
        }
    for (let y = 0; y < m.length; y++)
        for (let x = 0; x < m.length; x++) {
            if (m[y][x])
                dark++;
            if (y && x && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1])
                p += 3;
        }
    return p + Math.floor(Math.abs((dark * 100) / (m.length * m.length) - 50) / 5) * 10;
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
},
"sheet": function (exports, require) {
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PAGE = void 0;
exports.printable = printable;
exports.layoutSheet = layoutSheet;
exports.sheetOf = sheetOf;
exports.layoutShrink = layoutShrink;
exports.sheetPdf = sheetPdf;
exports.sheetHtml = sheetHtml;
// The printed count sheet. One layout, drawn once as text, lines and boxes, then written as a PDF (phones, Save as PDF) or
// as SVG pages (the register's print dialog). SheetItem has no quantity, cost or price, so none can reach the paper.
const qr_1 = require("./qr");
const counts_1 = require("./counts");
const packs_1 = require("./packs");
/** Points, letter portrait, y measured down from the top. */
exports.PAGE = { w: 612, h: 792, margin: 25 };
const ROW = 20, COL = 74, BODY = 9, BLANKS = 3, BOTTOM = exports.PAGE.h - exports.PAGE.margin - 56; // the footer with the QR code sits below BOTTOM
// Helvetica widths, 1/1000 of the size, for characters 32 to 126
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const width = (s, size, bold = false) => { let n = 0; for (const c of s)
    n += W[c.charCodeAt(0) - 32] ?? 600; return (n * size * (bold ? 1.07 : 1)) / 1000; };
/** The built-in PDF fonts cover Western European letters. Anything else is written without its accent, or as "?". */
function printable(s) {
    return [...String(s ?? '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\s+/g, ' ').trim()]
        .map((c) => { if (c.charCodeAt(0) < 256 && c.length === 1)
        return c; const plain = c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); return /^[\x20-\xff]+$/.test(plain) ? plain : '?'; }).join('');
}
function wrap(text, max, size) {
    const out = [];
    let line = '';
    for (let word of printable(text).split(' ')) {
        while (width(word, size) > max) {
            let n = word.length;
            while (n > 1 && width(word.slice(0, n), size) > max)
                n--;
            if (line) {
                out.push(line);
                line = '';
            }
            out.push(word.slice(0, n));
            word = word.slice(n);
        }
        if (!line)
            line = word;
        else if (width(`${line} ${word}`, size) <= max)
            line += ` ${word}`;
        else {
            out.push(line);
            line = word;
        }
    }
    if (line || !out.length)
        out.push(line);
    return out;
}
function layoutSheet(input) {
    const pages = [];
    let page = [], y = 0;
    const L = exports.PAGE.margin, R = exports.PAGE.w - exports.PAGE.margin, C1 = R - 2 * COL, C2 = R - COL;
    const text = (x, base, s, size = BODY, bold = false, to = page) => { to.push({ t: 'text', x, y: base, size, bold, text: s }); };
    const line = (x1, y1, x2, y2, w = 0.5) => { page.push({ t: 'line', x1, y1, x2, y2, w }); };
    const fill = (x, top, w, h, gray) => { page.push({ t: 'fill', x, y: top, w, h, gray }); };
    const center = (x1, x2, base, s, size = BODY, bold = false) => text((x1 + x2 - width(s, size, bold)) / 2, base, s, size, bold);
    const next = () => { page = []; pages.push(page); y = L + 30; };
    /** One table row: outline, the two boxes, and the text in the first column. */
    const row = (lines, o = {}) => {
        const h = o.h ?? Math.max(ROW, lines.length * 11 + 8);
        if (o.gray)
            fill(L, y, R - L, h, o.gray);
        lines.forEach((s, i) => text(L + 5, y + (h - (lines.length - 1) * 11) / 2 + i * 11 + 3.2, s, BODY, o.bold));
        if (o.boxes) {
            center(C1, C2, y + h / 2 + 3.2, o.boxes[0], BODY, true);
            center(C2, R, y + h / 2 + 3.2, o.boxes[1], BODY, true);
        }
        line(L, y + h, R, y + h);
        for (const x of [L, C1, C2, R])
            line(x, y, x, y + h);
        y += h;
    };
    const head = (vendor) => { const title = wrap(`VENDOR: ${vendor}`, C1 - L - 14, 10); line(L, y, R, y); row(title, { gray: 0.9, bold: true, boxes: ['Count', 'Recount'] }); };
    next();
    for (const v of input.vendors) {
        const name = v.name?.trim() || 'Unassigned', short = wrap(name, C1 - L - 120, BODY)[0];
        if (y + 3 * ROW > BOTTOM)
            next();
        head(name);
        const room = (h) => { if (y + h > BOTTOM) {
            next();
            head(name);
        } };
        for (const i of v.items) {
            const lines = wrap(i.pack ? `${i.name} (${i.pack})` : i.name, C1 - L - 10, BODY);
            room(Math.max(ROW, lines.length * 11 + 8));
            row(lines);
        }
        for (let n = 0; n < BLANKS; n++) {
            room(ROW);
            row(['']);
        }
        room(ROW);
        row([`Total, ${short}`], { gray: 0.95, bold: true });
        y += 14;
    }
    if (y + ROW > BOTTOM)
        next();
    line(L, y, R, y);
    row(wrap(`CATEGORY TOTAL: ${input.category}`, C1 - L - 10, BODY).slice(0, 2), { h: ROW + 4, gray: 0.9, bold: true });
    y += 16;
    const cols = [L, L + 150, L + 290, L + 430, R];
    if (y + 18 + 3 * 28 > BOTTOM)
        next();
    fill(L, y, R - L, 18, 0.9);
    line(L, y, R, y);
    ['Sign-off', 'Initials', 'Date', 'Time'].forEach((s, i) => text(cols[i] + 5, y + 12.4, s, BODY, true));
    for (const x of cols)
        line(x, y, x, y + 18 + 3 * 28);
    y += 18;
    line(L, y, R, y);
    for (const who of ['Counted by', 'Recounted by', 'Manager sign-off']) {
        text(L + 5, y + 17.2, who);
        y += 28;
        line(L, y, R, y);
    }
    const qr = (0, qr_1.qrMatrix)(input.link), cell = 46 / qr.length, title = wrap(input.category, R - L - 110, 13)[0];
    pages.forEach((p, n) => {
        const of = `Page ${n + 1} of ${pages.length}`;
        text(L, L + 14, title, 13, true, p);
        text(R - width(of, BODY), L + 14, of, BODY, false, p);
        p.push({ t: 'line', x1: L, y1: L + 21, x2: R, y2: L + 21, w: 0.75 });
        const top = exports.PAGE.h - exports.PAGE.margin - 46;
        text(L, top + 34, printable(`Count ${input.count_id}, generated ${input.generated_at} by ${input.generated_by}`), 7, false, p);
        text(L, top + 43, 'Scan the code with the Rackd Staff app or at the register to enter this count.', 7, false, p);
        qr.forEach((r, yy) => { for (let x = 0; x < r.length; x++) {
            if (!r[x])
                continue;
            let e = x;
            while (r[e + 1])
                e++;
            p.push({ t: 'fill', x: R - 46 + x * cell, y: top + yy * cell, w: (e - x + 1) * cell, h: cell, gray: 0 });
            x = e;
        } });
    });
    return pages;
}
/** The sheet of a generated count, in the order its lines are entered later. Lines written in by hand are not printed again. */
function sheetOf(c, tz) {
    const items = c.items.filter((i) => !i.write_in).sort((a, b) => a.sort_index - b.sort_index).map((i) => ({ name: i.name, vendor: i.vendor, pack: i.pack_name && i.pack_units ? (0, packs_1.packLabel)({ name: i.pack_name, units_per_pack: i.pack_units }) : null }));
    return layoutSheet({ category: c.category, vendors: (0, counts_1.byVendor)(items), count_id: (0, counts_1.shortId)(c.uid), generated_by: c.generated_by_name || 'Rackd', link: counts_1.COUNT_LINK + c.uid, generated_at: new Intl.DateTimeFormat('en-US', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(c.generated_at)) });
}
/** The shrink report as black and white pages: the first column takes the room, the others are numbers on the right. */
function layoutShrink(s, title, period, made) {
    const usd = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, pct = (n) => (n == null ? '-' : `${n}%`), L = exports.PAGE.margin + 11, R = exports.PAGE.w - exports.PAGE.margin - 11, cols = [R - 200, R - 100, R], pages = [];
    let page = [], y = 0;
    const text = (x, base, t, size = BODY, bold = false) => { page.push({ t: 'text', x, y: base, size, bold, text: t }); };
    const next = () => { page = []; pages.push(page); text(L, L + 12, printable(title), 13, true); text(L, L + 26, printable(period)); y = L + 40; };
    const row = (cells, bold = false) => {
        if (y + 16 > exports.PAGE.h - exports.PAGE.margin - 24)
            next();
        if (bold)
            page.push({ t: 'fill', x: L, y, w: R - L, h: 16, gray: 0.9 });
        text(L + 4, y + 11, wrap(cells[0], cols[0] - L - 70, BODY)[0], BODY, bold);
        cells.slice(1).forEach((c, i) => text(cols[i] - 4 - width(c, BODY, bold), y + 11, c, BODY, bold));
        page.push({ t: 'line', x1: L, y1: y + 16, x2: R, y2: y + 16, w: 0.4 });
        y += 16;
    };
    next();
    row(['Total', 'Units', 'At cost', '% of sales'], true);
    row(['Net shrink', String(s.units), usd(s.cost), pct(s.percent)]);
    row(['Shortages', String(s.short_units), usd(s.short_cost), '']);
    row(['Overages', String(s.over_units), usd(s.over_cost), '']);
    row(['Sales', '', usd(s.sales), '']);
    for (const [name, list] of [['Category', s.category], ['Vendor', s.vendor], ['Reason', s.reason], ['Day of week', s.weekday], ['Time of day', s.shift], ['Top items', s.items]]) {
        if (!list.length)
            continue;
        y += 12;
        if (y + 48 > exports.PAGE.h - exports.PAGE.margin - 24)
            next();
        row([name, 'Units', 'At cost', '% of sales'], true);
        for (const g of list)
            row([g.key, String(g.units), usd(g.cost), pct(g.percent)]);
    }
    pages.forEach((p, i) => { const of = `Page ${i + 1} of ${pages.length}`; p.push({ t: 'text', x: R - width(of, 8), y: exports.PAGE.h - exports.PAGE.margin, size: 8, bold: false, text: of }, { t: 'text', x: L, y: exports.PAGE.h - exports.PAGE.margin, size: 8, bold: false, text: printable(made) }); });
    return pages;
}
const n2 = (n) => String(Math.round(n * 100) / 100);
function sheetPdf(pages) {
    const str = (s) => `(${s.replace(/[\\()]/g, '\\$&')})`;
    const objects = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}]>>`,
        '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>'];
    for (const [i, marks] of pages.entries()) {
        const c = marks.map((m) => m.t === 'text' ? (m.text ? `BT /${m.bold ? 'B' : 'F'} ${m.size} Tf ${n2(m.x)} ${n2(exports.PAGE.h - m.y)} Td ${str(m.text)} Tj ET` : '')
            : m.t === 'line' ? `${m.w} w ${n2(m.x1)} ${n2(exports.PAGE.h - m.y1)} m ${n2(m.x2)} ${n2(exports.PAGE.h - m.y2)} l S` : `${m.gray} g ${n2(m.x)} ${n2(exports.PAGE.h - m.y - m.h)} ${n2(m.w)} ${n2(m.h)} re f 0 g`).filter(Boolean).join('\n');
        objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${exports.PAGE.w} ${exports.PAGE.h}]/Resources<</Font<</F 3 0 R/B 4 0 R>>>>/Contents ${6 + i * 2} 0 R>>`, `<</Length ${c.length}>>\nstream\n${c}\nendstream`);
    }
    let out = '%PDF-1.4\n';
    const at = [];
    objects.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
    return Uint8Array.from(out, (ch) => ch.charCodeAt(0));
}
/** A page for a browser window to print: one SVG per sheet of paper. */
function sheetHtml(pages, title) {
    const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const gray = (g) => { const v = Math.round(g * 255); return `rgb(${v},${v},${v})`; };
    const svg = pages.map((marks) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${exports.PAGE.w} ${exports.PAGE.h}">${marks.map((m) => m.t === 'text' ? `<text x="${n2(m.x)}" y="${n2(m.y)}" font-size="${m.size}"${m.bold ? ' font-weight="700"' : ''}${m.text ? ` textLength="${n2(width(m.text, m.size, m.bold))}" lengthAdjust="spacingAndGlyphs"` : ''}>${esc(m.text)}</text>`
        : m.t === 'line' ? `<path d="M${n2(m.x1)} ${n2(m.y1)}L${n2(m.x2)} ${n2(m.y2)}" stroke="#000" stroke-width="${m.w}"/>` : `<rect x="${n2(m.x)}" y="${n2(m.y)}" width="${n2(m.w)}" height="${n2(m.h)}" fill="${gray(m.gray)}" shape-rendering="${m.gray ? 'auto' : 'crispEdges'}"/>`).join('')}</svg>`).join('');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:letter portrait;margin:0}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}body{margin:0;font-family:Helvetica,Arial,sans-serif}svg{display:block;width:8.5in;height:11in;break-after:page}svg:last-child{break-after:auto}</style></head><body>${svg}</body></html>`;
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
