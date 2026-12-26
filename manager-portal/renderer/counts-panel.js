// Counts and shrink: sheets, entry, results and the shrink counter. One panel for the register, the Manager Portal and the Owner Console.
// Master copy: shared-ui/counts-panel.js (scripts/sync-shared-ui.js copies it into each app). Needs rackd-core.js.
// Every button is also checked by whatever answers rpc(); hiding one is only for tidiness.
window.RackdCountsPanel = (function () {
  const C = window.RackdCore;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const WORDS = {
    forbidden: 'You do not have access to this.', count_not_found: 'This count is not on file here. If it was made on another device, wait until that device is online.', count_closed: 'This count is finished or cancelled.', count_submitted: 'This count was submitted already. Only a recount can be changed now.',
    not_submitted: 'Submit the count first.', nothing_counted: 'Enter at least one count first.', no_items: 'No items match. Choose other items.', options_invalid: 'Check what to put on the sheet.', location_required: 'Choose a store.', units_invalid: 'Use whole numbers, zero or more.',
    name_required: 'Enter a name for the new item.', already_on_sheet: 'This item is on the sheet already.', item_not_found: 'This item is not on this count.', range_too_long: 'Choose a shorter period, two years at most.', threshold_invalid: 'A limit is a percentage above 0, up to 100.',
  };
  const words = (e) => { const m = String((e && e.message) || e); return WORDS[m] || (/PGRST202|could not find the function/i.test(m) ? 'Counts are not switched on in the cloud yet (migration 106).' : m); };
  const usd = (n) => Number(n || 0).toLocaleString(undefined, { style: 'currency', currency: 'USD' });
  const plus = (n) => (n > 0 ? `+${n}` : String(n));
  const STATUS = { generated: 'Printed, not started', counting: 'Being entered', review: 'Needs answers', completed: 'Done', cancelled: 'Cancelled' };
  const CSS = `.cp{color:var(--ink)}.cp *{box-sizing:border-box}.cp-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.cp-row>.grow{flex:1 1 200px}.cp h2{font-size:18px;margin:0}.cp h3{font-size:15px;margin:22px 0 8px}.cp p{margin:0}.cp-muted{color:var(--muted);font-size:13px}
.cp-btn{min-height:40px;padding:8px 14px;border:1px solid var(--line);border-radius:6px;background:var(--panel);color:var(--ink);font:inherit;font-weight:600;cursor:pointer}.cp-btn.main{background:var(--accent);border-color:var(--accent);color:#fff}.cp-btn[aria-selected=true],.cp-btn[aria-pressed=true]{border-color:var(--accent);box-shadow:inset 0 -2px 0 var(--accent)}.cp-btn:disabled{opacity:.5;cursor:default}.cp-btn.link{border:0;background:none;padding:8px 4px;text-decoration:underline;text-align:left}
.cp :is(button,input,select,a):focus-visible{outline:3px solid var(--accent);outline-offset:1px}
.cp input:not([type=checkbox]),.cp select{min-height:40px;padding:7px 10px;border:1px solid var(--line);border-radius:6px;background-color:var(--panel);color:var(--ink);font:inherit;width:auto;max-width:100%}.cp label{font-size:13px;font-weight:600;text-transform:none;letter-spacing:0;color:var(--ink)}.cp-f{display:grid;gap:4px}.cp [hidden]{display:none!important}
.cp-row+.cp-table,.cp-row+div>.cp-table{margin-top:12px}.cp-table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line)}.cp-table :is(th,td){padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle;font-size:14px}.cp-table th{font-size:12px;font-weight:700;color:var(--muted);text-transform:none;letter-spacing:0}.cp-table .n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.cp-table caption{text-align:left;font-weight:700;padding:16px 0 6px}
.cp-num{width:76px!important;text-align:right;font-variant-numeric:tabular-nums}.cp-cell{display:flex;gap:6px;align-items:center;white-space:nowrap}.cp-cell small{color:var(--muted)}
.cp-sum{display:flex;gap:10px 32px;flex-wrap:wrap;padding:14px 16px;border:1px solid var(--line);background:var(--panel);border-radius:6px;margin:14px 0}.cp-sum div{display:grid}.cp-sum b{font-size:20px;font-variant-numeric:tabular-nums}.cp-sum span{font-size:13px;color:var(--muted)}
.cp-note{padding:10px 14px;border-radius:6px;background:var(--warn-dim,var(--panel));border:1px solid var(--line);margin:10px 0}.cp-err{color:var(--bad);min-height:1.2em;margin-top:8px}.cp dialog,dialog.cp{margin:auto;width:min(520px,94vw);max-height:88vh;padding:20px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--ink)}dialog.cp::backdrop{background:rgba(0,0,0,.5)}`;
  const table = (cap, head, rows) => `<table class="cp-table">${cap ? `<caption>${cap}</caption>` : ''}<thead><tr>${head.map((h) => `<th scope="col"${h[0] === '#' ? ' class="n"' : ''}>${esc(h.replace('#', ''))}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;

  const download = (name, data, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
  /** The print dialog of the computer, for these pages only. */
  function printPages(pages, title) {
    const f = document.createElement('iframe'); f.setAttribute('aria-hidden', 'true'); f.title = 'Print'; f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    f.addEventListener('load', () => { f.contentWindow.addEventListener('afterprint', () => setTimeout(() => f.remove(), 500)); f.contentWindow.focus(); f.contentWindow.print(); });
    f.srcdoc = C.sheetHtml(pages, title); document.body.appendChild(f);
  }

  const css = () => { if (!document.getElementById('cp-css')) { const s = document.createElement('style'); s.id = 'cp-css'; s.textContent = CSS; document.head.appendChild(s); } };
  function dialog(title, html, save, saveText) {
    css();
    const d = document.createElement('dialog'); d.className = 'cp'; d.setAttribute('aria-label', title);
    d.innerHTML = `<form method="dialog"><h2 style="margin-bottom:14px">${esc(title)}</h2>${html}<div role="alert" class="cp-err"></div><div class="cp-row" style="justify-content:flex-end;margin-top:10px"><button type="button" class="cp-btn" data-x>${save ? 'Cancel' : 'Close'}</button>${save ? `<button class="cp-btn main" data-ok>${esc(saveText || 'Save')}</button>` : ''}</div></form>`;
    d.addEventListener('close', () => d.remove()); d.querySelector('[data-x]').addEventListener('click', () => d.close());
    d.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault(); if (!save) return; const ok = d.querySelector('[data-ok]'); ok.disabled = true;
      try { if ((await save(Object.fromEntries(new FormData(e.target)), d)) !== false) d.close(); } catch (x) { d.querySelector('.cp-err').textContent = words(x); } finally { ok.disabled = false; }
    });
    document.body.appendChild(d); d.showModal(); return d;
  }

  /** The short Generate dialog: also opened from the Print button of a category. Resolves with the new count. */
  async function generate(opts, preset) {
    const { rpc } = opts, me = opts.me || (await rpc('ta_me', {})), cats = await rpc('ta_categories', {}), start = preset && preset.start;
    return new Promise((done) => {
      const d = dialog(start ? 'Start a count' : 'Generate a count sheet', `<div class="cp-f" style="gap:14px"><label class="cp-f">Category<select name="category" required>${cats.map((c) => `<option${preset && preset.category.toLowerCase() === c.toLowerCase() ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        ${me.locations.length > 1 ? `<label class="cp-f">Store<select name="store">${me.locations.map((l) => `<option value="${esc(l.id)}"${opts.location === l.id ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>` : ''}
        <label class="cp-f">Items<select name="which"><option value="all">All active items</option><option value="in_stock">Only items with stock above zero</option><option value="not_counted">Not counted lately</option><option value="random">A random sample</option></select></label>
        <label class="cp-f" data-for="not_counted" hidden>Not counted in the last (days)<input name="days" type="number" min="1" max="730" value="30"></label><label class="cp-f" data-for="random" hidden>How many items<input name="sample" type="number" min="1" max="500" value="20"></label>
        <p class="cp-muted">Sorted by vendor, then item name. The sheet uses the stock of this moment.</p></div>`,
      async (f, box) => {
        const o = { which: f.which, ...(f.which === 'not_counted' ? { days: Number(f.days) } : f.which === 'random' ? { sample: Number(f.sample) } : {}) };
        const uid = box.dataset.uid || (box.dataset.uid = crypto.randomUUID());                    // pressing twice makes one count
        const c = await rpc('ct_generate', { p_session: uid, p_location: f.store || (me.locations[0] && me.locations[0].id) || null, p_category: f.category, p_options: o });
        if (!start) ready(c, me); done(c);
      }, start ? 'Start' : 'Generate');
      const which = d.querySelector('[name=which]'), show = () => d.querySelectorAll('[data-for]').forEach((x) => { x.hidden = x.dataset.for !== which.value; x.querySelector('input').disabled = x.hidden; });
      which.addEventListener('change', show); show(); d.addEventListener('close', () => done(null));
    });
  }
  function sheetButtons(c, me, box) {
    const pages = () => C.sheetOf(c, me.timezone), name = `count-${c.category.replace(/[^\w-]+/g, '-').toLowerCase()}-${C.shortId(c.uid)}`;
    box.querySelector('[data-print]').addEventListener('click', () => printPages(pages(), `${c.category} count`)); box.querySelector('[data-pdf]').addEventListener('click', () => download(name + '.pdf', C.sheetPdf(pages()), 'application/pdf'));
  }
  const SHEET = '<button type="button" class="cp-btn main" data-print>Print</button><button type="button" class="cp-btn" data-pdf>Save as PDF</button>';
  function ready(c, me) {
    const d = dialog(`${c.category}: ${c.items.length} items`, `<p>Count ${C.shortId(c.uid)} is ready.</p>${leftOut(c)}<div class="cp-row" style="margin-top:14px">${SHEET}</div><p class="cp-muted" style="margin-top:12px">Count on paper. Then a manager scans the code on the sheet, or opens the count in the list, and enters the numbers.</p>`);
    sheetButtons(c, me, d);
  }
  const leftOut = (c) => (c.left_out && c.left_out.length ? `<p class="cp-note">Not on the sheet, because their stock is kept per variant: ${esc(c.left_out.slice(0, 8).join(', '))}${c.left_out.length > 8 ? ` and ${c.left_out.length - 8} more` : ''}. Count these on the item itself.</p>` : '');

  function mount(el, opts) {
    const { rpc, toast } = opts; let me, view = opts.view || 'counts', open = opts.open || null, alive = true, leave = null;
    css(); el.classList.add('cp');
    const can = (k) => me.permissions[k] === true, when = (at) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: me.timezone });
    const date = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    const act = async (btn, fn) => { if (btn) btn.disabled = true; try { return await fn(); } catch (e) { toast(words(e), true); return undefined; } finally { if (btn) btn.disabled = false; } };
    const tabs = () => [['counts', 'Counts', can('run_inventory_count') || can('view_variance')], ['shrink', 'Shrink', can('view_shrink')], ['limits', 'Limits and reasons', me.role === 'owner' && !opts.register]].filter((t) => t[2]);
    async function show(next, uid) {
      if (leave && !(await leave())) return; leave = null;
      if (next) { view = next; open = uid || null; }
      const list = tabs(); if (!list.length) { el.innerHTML = `<p>${WORDS.forbidden}</p>`; return; }
      if (!list.some((t) => t[0] === view)) view = list[0][0];
      el.innerHTML = `<div class="cp-row" role="tablist" style="margin-bottom:16px">${list.map(([k, t]) => `<button class="cp-btn" role="tab" aria-selected="${k === view}" data-v="${k}">${t}</button>`).join('')}</div><div data-body><p class="cp-muted">Loading…</p></div>`;
      el.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => show(b.dataset.v)));
      const box = el.querySelector('[data-body]');                    // a slow page that finishes later writes into its own, detached box
      try { await (view === 'shrink' ? shrink(box) : view === 'limits' ? limits(box) : open ? count(box, open) : counts(box)); } catch (e) { box.innerHTML = `<p class="cp-note" role="alert">${esc(words(e))}</p>${open ? '<button class="cp-btn" data-back>All counts</button>' : ''}`; const b = box.querySelector('[data-back]'); if (b) b.addEventListener('click', () => show('counts')); }
    }

    // ------------------------------------------------------------ the list
    async function counts(box) {
      const list = await rpc('ct_sessions', { p_location: opts.location || null, p_limit: 100 });
      box.innerHTML = `<div class="cp-row">${can('run_inventory_count') ? '<button class="cp-btn main" data-new>Generate a count sheet</button>' : ''}<form data-scan class="cp-row grow"><input class="grow" aria-label="Scan the code on a printed sheet" placeholder="Scan the code on a printed sheet" autocomplete="off"></form></div>
        ${list.length ? table('', ['Category', 'Status', 'Generated', '#Counted', '#Result'], list.map((c) => `<tr><td><button class="cp-btn link" data-c="${esc(c.uid)}">${esc(c.category)}</button><div class="cp-muted">${C.shortId(c.uid)}${me.locations.length > 1 ? `, ${esc((me.locations.find((l) => l.id === c.location_id) || {}).name || '')}` : ''}</div></td>
          <td>${STATUS[c.status]}</td><td>${when(c.generated_at)}<div class="cp-muted">${esc(c.generated_by_name || '')}</div></td><td class="n">${c.counted} of ${c.total}</td><td class="n">${c.off == null ? '' : c.off ? `${c.off} off, ${usd(c.net_cost)}` : 'All match'}</td></tr>`)) : '<p class="cp-muted" style="margin-top:20px">No counts yet. Generate a sheet, count on paper, then enter the numbers here.</p>'}`;
      const n = box.querySelector('[data-new]'); if (n) n.addEventListener('click', () => act(n, async () => { if (await generate({ ...opts, me })) await counts(box); }));
      box.querySelectorAll('[data-c]').forEach((b) => b.addEventListener('click', () => show('counts', b.dataset.c)));
      box.querySelector('[data-scan]').addEventListener('submit', (e) => { e.preventDefault(); const i = e.target.querySelector('input'), uid = C.countFromCode(i.value); if (uid) void show('counts', uid); else { toast('That is not the code of a count sheet.', true); i.select(); } });
    }

    // ------------------------------------------------------------ one count
    async function count(box, uid) {
      const c = await rpc('ct_session', { p_session: uid });
      if (c.status === 'review' || c.status === 'completed') return can('view_variance') ? results(box, c) : void (box.innerHTML = `${top(c)}<p class="cp-note">Submitted. Someone who can see count results has to look at it.</p>`, wire(box, c));
      if (c.status === 'cancelled' || !can('run_inventory_count')) { box.innerHTML = `${top(c)}<p class="cp-note">${c.status === 'cancelled' ? 'This count was cancelled. Nothing was changed.' : 'This count is still being entered.'}</p>`; return wire(box, c); }
      return entry(box, c);
    }
    const top = (c, buttons = '') => `<button class="cp-btn link" data-back>All counts</button><div class="cp-row" style="margin:4px 0 12px"><div class="grow"><h2>${esc(c.category)}</h2><p class="cp-muted">Count ${C.shortId(c.uid)}, ${when(c.generated_at)}${c.generated_by_name ? ` by ${esc(c.generated_by_name)}` : ''}. ${STATUS[c.status]}.</p></div>${buttons}</div>`;
    const wire = (box) => box.querySelector('[data-back]').addEventListener('click', () => show('counts'));

    function entry(box, c) {
      const items = [...c.items].sort((a, b) => a.sort_index - b.sort_index), groups = C.byVendor(items.filter((i) => !i.write_in)), extra = items.filter((i) => i.write_in), waiting = new Map(); let running = null, timer = 0;
      if (extra.length) groups.push({ name: 'Written in by hand', items: extra });
      const field = (i, type) => { const per = i.pack_units, s = per ? C.packAndLoose(i[type], per) : { packs: null, loose: i[type] }, say = type === 'count' ? 'Count' : 'Recount', one = (k, v, label) => `<input class="cp-num" inputmode="numeric" autocomplete="off" data-i="${i.uid}" data-t="${type}" data-k="${k}" value="${v ?? ''}" aria-label="${esc(`${say}, ${i.name}, ${label}`)}">`;
        return `<div class="cp-cell">${per ? `${one('packs', s.packs, C.packLabel({ name: i.pack_name, units_per_pack: per }))}<small>× ${per} +</small>` : ''}${one('loose', s.loose, per ? 'loose units' : 'units')}</div>`; };
      box.innerHTML = `${top(c, `${SHEET.replace(' main', '')}<button class="cp-btn" data-cancel>Cancel count</button><button class="cp-btn main" data-submit>Submit for review</button>`)}
        <div class="cp-row"><form data-find class="grow cp-row"><input class="grow" aria-label="Scan or type a barcode to jump to its item" placeholder="Scan an item to jump to it" autocomplete="off"></form><button class="cp-btn" data-add>Add an item that is not on the sheet</button><span class="cp-muted" role="status" data-saved>Every number is saved as you go.</span></div>
        ${groups.map((g) => table(`Vendor: ${esc(g.name || 'Unassigned')}`.replace('Vendor: Written', 'Written'), ['Item', 'Count', 'Recount'], g.items.map((i) => `<tr><td>${esc(i.name)}${i.placeholder ? ' <span class="cp-muted">(new, to finish later)</span>' : ''}${i.pack_units ? `<div class="cp-muted">${esc(C.packLabel({ name: i.pack_name, units_per_pack: i.pack_units }))}, then loose units</div>` : ''}</td><td>${field(i, 'count')}</td><td>${field(i, 'recount')}</td></tr>`))).join('')}`;
      wire(box); sheetButtons(c, me, box);
      const said = box.querySelector('[data-saved]');
      const read = (uid, type) => {
        const by = (k) => box.querySelector(`[data-i="${uid}"][data-t="${type}"][data-k="${k}"]`), p = by('packs'), l = by('loose'), num = (x) => { if (!x || x.value.trim() === '') return null; const n = Number(x.value); return Number.isInteger(n) && n >= 0 ? n : NaN; };
        const a = num(p), b = num(l), i = items.find((x) => x.uid === uid); for (const [x, n] of [[p, a], [l, b]]) if (x) x.setAttribute('aria-invalid', Number.isNaN(n)), (x.style.borderColor = Number.isNaN(n) ? 'var(--bad)' : '');
        return Number.isNaN(a) || Number.isNaN(b) ? undefined : a == null && b == null ? null : C.toBaseUnits(a || 0, i.pack_units || 1, b || 0);
      };
      const send = async () => {
        while (waiting.size) { const batch = [...waiting]; await rpc('ct_entry', { p_session: c.uid, p_entries: batch.map(([, e]) => e) }); for (const [k, e] of batch) if (waiting.get(k) === e) waiting.delete(k); }
      };
      const flush = () => (running = running || send().then(() => { said.textContent = 'Saved.'; }, (e) => { said.textContent = `Not saved yet: ${words(e)}`; clearTimeout(timer); if (alive && box.isConnected) timer = setTimeout(flush, 5000); throw e; }).finally(() => { running = null; }));
      const save = (x) => {
        const { i, t } = x.dataset, item = items.find((y) => y.uid === i), units = read(i, t), k = i + t;
        if (units === undefined) { said.textContent = WORDS.units_invalid; return; }
        if (units === item[t]) return;
        item[t] = units; waiting.set(k, { uid: crypto.randomUUID(), item: i, type: t, units, at: new Date().toISOString() }); said.textContent = 'Saving…'; clearTimeout(timer); timer = setTimeout(() => flush().catch(() => undefined), 300);
      };
      const all = () => { box.querySelectorAll('[data-i]').forEach(save); clearTimeout(timer); return flush(); };
      box.addEventListener('change', (e) => { if (e.target.dataset.i) save(e.target); });
      box.addEventListener('focusin', (e) => { if (e.target.dataset && e.target.dataset.i) e.target.select(); });
      box.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !e.target.dataset.i) return; e.preventDefault(); save(e.target);
        const same = [...box.querySelectorAll(`[data-t="${e.target.dataset.t}"]`)], n = same[same.indexOf(e.target) + 1]; if (n) n.focus(); else box.querySelector('[data-submit]').focus();
      });
      const jump = (i) => { const x = box.querySelector(`[data-i="${i.uid}"][data-t="${i.count == null ? 'count' : 'recount'}"]`); x.scrollIntoView({ block: 'center' }); x.focus(); };
      box.querySelector('[data-find]').addEventListener('submit', (e) => { e.preventDefault(); const x = e.target.querySelector('input'), code = x.value.trim(), i = items.find((y) => (y.codes || [y.barcode]).includes(code)); x.value = ''; if (i) jump(i); else if (code) add(code); });
      const reload = async (n) => { Object.assign(c, n); entry(box, c); };
      const add = (code) => {
        const looks = code || '', d = dialog('Add an item', `<p class="cp-muted">Search the item list first. If it is not there, add it as a new item. It is marked to be finished later.</p><label class="cp-f" style="margin-top:12px">Name or barcode<input name="q" value="${esc(looks)}" autocomplete="off"></label><div data-hits style="margin:10px 0"></div><label class="cp-f">Name of the new item<input name="name" maxlength="120"></label>`,
          async (f, dd) => { if (!f.name.trim()) throw new Error('name_required'); await all(); const code2 = /^\S*\d\S*$/.test(f.q.trim()) ? f.q.trim() : null; await reload(await rpc('ct_add_item', { p_session: c.uid, p_item: dd.dataset.uid || (dd.dataset.uid = crypto.randomUUID()), p_barcode: code2, p_name: f.name })); }, 'Add as new item');
        const q = d.querySelector('[name=q]'), hits = d.querySelector('[data-hits]'); let t = 0;
        const find = async () => { const s = q.value.trim(); if (s.length < 2) { hits.innerHTML = ''; return; } let r = []; try { r = await rpc('ta_inventory', { p_location: c.location_id, p_search: s, p_limit: 6 }); } catch { /* the new item can still be added */ } if (q.value.trim() !== s) return;
          hits.innerHTML = r.length ? r.map((x, n) => `<button type="button" class="cp-btn link" style="display:block" data-h="${n}">${esc(x.name)} <span class="cp-muted">${esc(x.barcode || '')}</span></button>`).join('') : '<p class="cp-muted">Nothing found.</p>';
          hits.querySelectorAll('[data-h]').forEach((b) => b.addEventListener('click', async () => { const it = r[b.dataset.h]; try { const on = items.find((y) => y.barcode && y.barcode === it.barcode); if (on) { d.close(); return jump(on); } await all(); await reload(await rpc('ct_add_item', { p_session: c.uid, p_item: crypto.randomUUID(), p_barcode: it.barcode })); d.close(); } catch (e) { d.querySelector('.cp-err').textContent = words(e); } return undefined; })); };
        q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(find, 250); }); void find();
      };
      box.querySelector('[data-add]').addEventListener('click', () => add(''));
      box.querySelector('[data-cancel]').addEventListener('click', () => dialog('Cancel this count?', '<p>The numbers entered so far stay on file, and no stock is changed. A cancelled count cannot be opened again.</p>', async () => { await rpc('ct_cancel', { p_session: c.uid }); waiting.clear(); toast('Count cancelled'); await show('counts'); }, 'Cancel the count'));
      const submit = box.querySelector('[data-submit]'); submit.addEventListener('click', () => act(submit, async () => {
        await all(); const left = items.filter((i) => i.count == null && i.recount == null).length, go = async () => { await rpc('ct_submit', { p_session: c.uid }); await show('counts', c.uid); };
        if (!left) return go(); return void dialog('Submit this count?', `<p>${left} of ${items.length} items have no count. They are left alone: their stock does not change.</p>`, go, 'Submit');
      }));
      leave = async () => { try { await all(); return true; } catch { return !waiting.size || confirm('Some numbers are not saved. Leave anyway?'); } };
      if (!box.contains(document.activeElement)) box.querySelector('[data-find] input').focus();
    }

    // ------------------------------------------------------------ results
    async function results(box, c, all = false) {
      const r = await rpc('ct_results', { p_session: c.uid }), t = C.countTotals(r.items), open2 = r.items.filter(C.needsAnswer), list = C.byImpact(all ? r.items : r.items.filter((i) => i.difference || i.answer)), answer = can('approve_count');
      const reasons = [...C.COUNT_REASONS.filter(([k]) => k === 'count_correction' || !r.reasons || r.reasons.includes(k)), ...(r.reasons || []).filter((x) => !C.COUNT_REASONS.some(([k]) => k === x)).map((x) => [x, x])];
      const why = (id) => `<select data-r="${id}" aria-label="Reason">${reasons.map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select><input data-n="${id}" maxlength="300" placeholder="Note" aria-label="Note" style="width:110px">`;
      const cell = (i) => (i.answer ? `${i.answer === 'yes' ? 'Updated' : 'Reviewed, not changed'}<div class="cp-muted">${esc([C.reasonLabel(i.reason_code), i.note].filter(Boolean).join(': '))}</div>` : i.superseded ? 'A newer count of this item was used' : !i.difference ? 'Matches' : !answer ? 'Waiting for an answer'
        : `<div class="cp-row" style="gap:6px"><button class="cp-btn main" data-yes="${i.uid}" aria-label="Yes, update ${esc(i.name)} to ${i.counted}">Yes</button><button class="cp-btn" data-no="${i.uid}" aria-label="No, leave ${esc(i.name)}">No</button>${why(i.uid)}${can('run_inventory_count') ? `<button class="cp-btn link" data-re="${i.uid}" aria-label="Recount ${esc(i.name)}">Recount</button>` : ''}</div>`);
      const by = (key) => { const m = new Map(); for (const i of r.items) { const k = i[key] || (key === 'vendor' ? 'Unassigned' : 'Uncategorized'); m.set(k, [...(m.get(k) || []), i]); } return [...m].map(([k, v]) => { const x = C.countTotals(v); return `<tr><td>${esc(k)}</td><td class="n">${x.counted}</td><td class="n">${x.expected}</td><td class="n">${plus(x.net)}</td><td class="n">${usd(x.net_cost)}</td></tr>`; }); };
      box.innerHTML = `${top({ ...c, ...r }, SHEET.replace(' main', '') + (r.status === 'review' && !r.items.some((i) => i.answer === 'yes') ? '<button class="cp-btn" data-cancel>Cancel count</button>' : ''))}
        ${r.approved_by_name ? `<p class="cp-muted">Finished by ${esc(r.approved_by_name)}, ${when(r.approved_at)}.</p>` : ''}
        <div class="cp-sum"><div><b>${t.off}</b><span>of ${t.items} counted items are off</span></div><div><b>${t.counted}</b><span>units counted</span></div><div><b>${t.expected}</b><span>units expected</span></div><div><b>${plus(t.net)}</b><span>net, ${usd(t.net_cost)} at cost</span></div><div><b>${t.short}</b><span>short, ${usd(t.short_cost)}</span></div><div><b>${t.over}</b><span>over, ${usd(t.over_cost)}</span></div></div>
        ${r.not_counted ? `<p class="cp-note">${r.not_counted} ${r.not_counted === 1 ? 'item was' : 'items were'} not counted. Their stock stays as it is.</p>` : ''}
        <div class="cp-row">${open2.length && answer ? `<strong class="grow">Update system inventory to the counted number?</strong><button class="cp-btn" data-all="yes">Yes to all ${open2.length}</button><button class="cp-btn" data-all="no">No to all ${open2.length}</button>` : `<span class="grow">${open2.length ? '' : t.off ? 'Every difference has an answer.' : 'Every counted item matches.'}</span>`}<button class="cp-btn" aria-pressed="${all}" data-show>${all ? 'Show only differences' : 'Show all items'}</button></div>
        ${list.length ? `<div style="overflow-x:auto">${table('', ['Item', '#Expected', '#Counted', '#Difference', '#At cost', '#At retail', 'Update to counted?'], list.map((i) => `<tr><td>${esc(i.name)}<div class="cp-muted">${esc(i.vendor || 'Unassigned')}${i.recount != null ? `. Counted ${i.count ?? 'nothing'}, recounted ${i.recount}` : ''}</div></td><td class="n">${i.expected}</td><td class="n">${i.counted}</td><td class="n"><strong>${plus(i.difference)}</strong></td><td class="n">${usd(i.difference * i.unit_cost)}</td><td class="n">${usd(i.difference * i.unit_price)}</td><td>${cell(i)}</td></tr>`))}</div>` : ''}
        ${table('By vendor', ['Vendor', '#Counted', '#Expected', '#Net', '#At cost'], by('vendor'))}${table('By category', ['Category', '#Counted', '#Expected', '#Net', '#At cost'], by('category'))}`;
      wire(box); sheetButtons(c, me, box);
      const val = (a, id) => { const x = box.querySelector(`[data-${a}="${id}"]`); return x ? x.value : null; };
      const post = async (ids, a) => { const x = await rpc('ct_answer', { p_session: c.uid, p_answers: ids.map((id) => ({ uid: crypto.randomUUID(), item: id, answer: a, reason: val('r', id), note: val('n', id) || null, at: new Date().toISOString() })) }); toast(a === 'yes' ? `${x.applied} ${x.applied === 1 ? 'item' : 'items'} updated` : 'Left as it was'); await results(box, c, all); };
      for (const a of ['yes', 'no']) box.querySelectorAll(`[data-${a}]`).forEach((b) => b.addEventListener('click', () => act(b, () => post([b.dataset[a]], a))));
      box.querySelectorAll('[data-all]').forEach((b) => b.addEventListener('click', () => dialog(b.dataset.all === 'yes' ? `Update ${open2.length} items?` : `Leave ${open2.length} items as they are?`, `<p>${b.dataset.all === 'yes' ? `Stock is set to the counted number for each item. Net change ${plus(C.countTotals(open2).net)} units, ${usd(C.countTotals(open2).net_cost)} at cost.` : 'Stock does not change. Each item is logged as reviewed.'}</p>`, () => post(open2.map((i) => i.uid), b.dataset.all), b.dataset.all === 'yes' ? 'Yes to all' : 'No to all')));
      box.querySelectorAll('[data-re]').forEach((b) => b.addEventListener('click', () => { const i = r.items.find((x) => x.uid === b.dataset.re), per = i.pack_units;
        dialog(`Recount ${i.name}`, `<div class="cp-row">${per ? `<label class="cp-f">${esc(C.packLabel({ name: i.pack_name, units_per_pack: per }))}<input class="cp-num" name="packs" inputmode="numeric"></label>` : ''}<label class="cp-f">${per ? 'Loose units' : 'Units'}<input class="cp-num" name="loose" inputmode="numeric"></label></div>`,
          async (f) => { const a = Number(f.packs || 0), l = Number(f.loose || 0); if (!(f.packs || f.loose) || !Number.isInteger(a) || !Number.isInteger(l) || a < 0 || l < 0) throw new Error('units_invalid'); await rpc('ct_entry', { p_session: c.uid, p_entries: [{ uid: crypto.randomUUID(), item: i.uid, type: 'recount', units: C.toBaseUnits(a, per || 1, l), at: new Date().toISOString() }] }); await results(box, c, all); }); }));
      box.querySelector('[data-show]').addEventListener('click', () => act(null, () => results(box, c, !all)));
      const x = box.querySelector('[data-cancel]'); if (x) x.addEventListener('click', () => dialog('Cancel this count?', '<p>No stock is changed. A cancelled count cannot be opened again.</p>', async () => { await rpc('ct_cancel', { p_session: c.uid }); toast('Count cancelled'); await show('counts'); }, 'Cancel the count'));
    }

    // ------------------------------------------------------------ shrink
    let period = 'month', from = null, to = null, by = 'category', place = opts.location || '';
    async function shrink(box) {
      const today = C.localDate(Date.now(), me.timezone), r = period === 'custom' && from && to && from <= to ? { from, to: C.addDays(to, 1), before: C.addDays(from, -Math.round((Date.parse(to) - Date.parse(from)) / 864e5) - 1) } : C.shrinkRange(period === 'custom' ? 'month' : period, today), b = C.shrinkBefore(r);
      const [d, last] = await Promise.all([rpc('ct_shrink', { p_from: b.from, p_to: r.to, p_location: place || null }), rpc('ct_sessions', { p_location: place || null, p_limit: 100 })]);
      const s = C.summarizeShrink(d.lines, d.sales, r.from, r.to, d.timezone), p = C.summarizeShrink(d.lines, d.sales, b.from, b.to, d.timezone), over = period === 'month' ? C.overLimit(s, d.thresholds) : [], diff = Math.round((s.cost - p.cost) * 100) / 100;
      const title = `Shrink, ${date(r.from)} to ${date(C.addDays(r.to, -1))}`, pct = (n) => (n == null ? 'No sales' : `${n}%`), pages = () => C.layoutShrink(s, 'Shrink', `${date(r.from)} to ${date(C.addDays(r.to, -1))}${place ? `, ${(me.locations.find((l) => l.id === place) || {}).name}` : ''}`, `Made ${when(Date.now())} by ${me.name}`);
      const GROUPS = [['category', 'Category'], ['vendor', 'Vendor'], ['reason', 'Reason'], ['weekday', 'Day of week'], ['shift', 'Time of day']], name = `shrink-${r.from}-to-${C.addDays(r.to, -1)}`, rows = (g) => g.map((x) => `<tr><td>${esc(x.key)}</td><td class="n">${x.units}</td><td class="n">${usd(x.cost)}</td><td class="n">${x.percent == null ? '' : `${x.percent}%`}</td></tr>`);
      box.innerHTML = `<div class="cp-row">${[['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['custom', 'Dates']].map(([k, t]) => `<button class="cp-btn" aria-pressed="${k === period}" data-p="${k}">${t}</button>`).join('')}
          ${period === 'custom' ? `<label class="cp-row" style="gap:6px">From <input type="date" data-from value="${from || r.from}" max="${today}"></label><label class="cp-row" style="gap:6px">to <input type="date" data-to value="${to || today}" max="${today}"></label>` : ''}
          ${me.locations.length > 1 ? `<select data-place aria-label="Store"><option value="">All stores</option>${me.locations.map((l) => `<option value="${esc(l.id)}"${l.id === place ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select>` : ''}<span class="grow"></span><button class="cp-btn" data-csv>Export CSV</button><button class="cp-btn" data-pdf2>Save as PDF</button><button class="cp-btn" data-print2>Print</button></div>
        <div class="cp-sum"><div><b>${usd(s.cost)}</b><span>net shrink at cost, ${s.units} units</span></div><div><b>${pct(s.percent)}</b><span>of ${usd(s.sales)} sales</span></div><div><b>${usd(s.short_cost)}</b><span>short, ${s.short_units} units</span></div><div><b>${usd(s.over_cost)}</b><span>over, ${s.over_units} units</span></div><div><b>${diff ? usd(Math.abs(diff)) : 'Same'}</b><span>${diff > 0 ? 'more than' : diff < 0 ? 'less than' : 'as'} ${date(b.from)} to ${date(C.addDays(b.to, -1))}${b.from.slice(0, 4) !== r.from.slice(0, 4) ? `, ${b.from.slice(0, 4)}` : ''}</span></div></div>
        ${over.map((g) => `<p class="cp-note" role="status">${esc(g.key)} is at ${g.percent}% of its sales this month. Your limit is ${g.limit}%.</p>`).join('')}
        <div class="cp-row" style="margin-top:16px"><label class="cp-row" style="gap:6px">Break down by <select data-by>${GROUPS.map(([k, t]) => `<option value="${k}"${k === by ? ' selected' : ''}>${t}</option>`).join('')}</select></label></div>
        ${s[by].length ? table('', [GROUPS.find((g) => g[0] === by)[1], '#Units', '#At cost', '#% of sales'], rows(s[by])) : '<p class="cp-muted" style="margin:10px 0">Nothing was recorded in this period.</p>'}
        ${s.items.length ? table('Items with the most shrink', ['Item', '#Units', '#At cost', '#% of sales'], rows(s.items)) : ''}
        ${table('Last counts', ['Category', 'Status', 'Generated', 'Finished by', '#Result'], last.slice(0, 10).map((c) => `<tr><td>${can('view_variance') || can('run_inventory_count') ? `<button class="cp-btn link" data-c="${esc(c.uid)}">${esc(c.category)}</button>` : esc(c.category)}</td><td>${STATUS[c.status]}</td><td>${when(c.generated_at)}</td><td>${esc(c.approved_by_name || '')}</td><td class="n">${c.off == null ? '' : c.off ? `${c.off} off, ${usd(c.net_cost)}` : 'All match'}</td></tr>`))}
        <p style="margin-top:14px">${d.open_counts === 1 ? '1 count is' : `${d.open_counts} counts are`} not finished.</p>${d.flagged.length ? `<h3>Added during a count, to finish</h3><p>${d.flagged.map((f) => `${esc(f.name)} (${esc(f.barcode || 'no barcode')})`).join(', ')}. Set a price, cost and vendor on the register.</p>` : ''}
        <p class="cp-muted" style="margin-top:14px">Shrink is the approved count corrections plus stock removed as damaged, expired, theft, write-off or vendor shortage. Voids, refunds and drawer openings are not part of it.${opts.sales && can('view_sales_audit') ? ' <button class="cp-btn link" data-sales>See them in the sales audit</button>' : ''}</p>`;
      const on = (q, ev, f) => { const x = box.querySelector(q); if (x) x.addEventListener(ev, f); }, again = () => act(null, () => shrink(box));
      box.querySelectorAll('[data-p]').forEach((x) => x.addEventListener('click', () => { period = x.dataset.p; if (period === 'custom') { from = from || r.from; to = to || today; } void again(); }));
      const dates = () => { from = box.querySelector('[data-from]').value; to = box.querySelector('[data-to]').value; if (from && to && from <= to) void again(); }; on('[data-from]', 'change', dates); on('[data-to]', 'change', dates);
      on('[data-place]', 'change', (e) => { place = e.target.value; void again(); }); on('[data-by]', 'change', (e) => { by = e.target.value; void again(); });
      on('[data-csv]', 'click', () => download(name + '.csv', C.shrinkCsv(s, r.from, C.addDays(r.to, -1)), 'text/csv')); on('[data-pdf2]', 'click', () => download(name + '.pdf', C.sheetPdf(pages()), 'application/pdf')); on('[data-print2]', 'click', () => printPages(pages(), title));
      on('[data-sales]', 'click', () => opts.sales()); box.querySelectorAll('[data-c]').forEach((x) => x.addEventListener('click', () => show('counts', x.dataset.c)));
    }
    async function limits(box) {
      const today = C.localDate(Date.now(), me.timezone), [d, cats] = await Promise.all([rpc('ct_shrink', { p_from: today, p_to: C.addDays(today, 1) }), rpc('ta_categories', {})]), at = (c) => { const k = Object.keys(d.thresholds).find((x) => x.toLowerCase() === c.toLowerCase()); return k ? d.thresholds[k] : ''; }, used = (k) => !d.reasons || d.reasons.includes(k), own = (d.reasons || []).filter((x) => !C.COUNT_REASONS.some(([k]) => k === x));
      box.innerHTML = `<form><h2>Shrink limits</h2><p class="cp-muted" style="margin:4px 0 12px">When a category's shrink goes over its limit in a month, everyone who can see shrink gets one notification. Leave empty for no limit.</p>${table('', ['Category', '#Limit, % of its sales'], cats.map((c) => `<tr><td>${esc(c)}</td><td class="n"><input class="cp-num" type="number" min="0.1" max="100" step="0.1" data-cat="${esc(c)}" value="${at(c)}" aria-label="Limit for ${esc(c)}"></td></tr>`))}
        <h2 style="margin-top:28px">Reasons for a correction</h2><p class="cp-muted" style="margin:4px 0 12px">Choosing one is optional. “Count correction” is always there.</p>${C.COUNT_REASONS.filter(([k]) => k !== 'count_correction').map(([k, v]) => `<label style="display:flex;gap:8px;align-items:center;padding:4px 0;font-weight:400"><input type="checkbox" data-reason="${k}" style="width:auto"${used(k) ? ' checked' : ''}> ${esc(v)}</label>`).join('')}
        <label class="cp-f" style="margin:12px 0">Your own reasons, separated by commas<input data-own value="${esc(own.join(', '))}" maxlength="400"></label><button class="cp-btn main">Save</button></form>`;
      box.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); void act(e.submitter, async () => {
        const t = {}; box.querySelectorAll('[data-cat]').forEach((x) => { if (x.value !== '') t[x.dataset.cat.toLowerCase()] = Number(x.value); });
        await rpc('ct_settings_save', { p_thresholds: t, p_reasons: ['count_correction', ...[...box.querySelectorAll('[data-reason]:checked')].map((x) => x.dataset.reason), ...box.querySelector('[data-own]').value.split(',').map((x) => x.trim().slice(0, 40)).filter(Boolean)] }); toast('Saved');
      }); });
    }

    el.innerHTML = '<p class="cp-muted">Loading…</p>';
    rpc('ta_me', {}).then((x) => { if (alive) { me = x; return show(); } return undefined; }).catch((e) => { if (alive) el.innerHTML = `<p class="cp-note" role="alert">${esc(words(e))}</p>`; });
    return { unmount() { alive = false; if (leave) void leave(); }, leave: async () => (leave ? leave() : true) };
  }
  return { mount, generate, words };
})();
