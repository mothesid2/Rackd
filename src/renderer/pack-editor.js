// Pack editor used by the POS inventory page, the Manager Portal and the Owner Console.
// Master copy: shared-ui/pack-editor.js (scripts/sync-shared-ui.js copies it into each app). Needs rackd-core.js.
window.RackdPackEditor = (function () {
  const C = window.RackdCore;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const uuid = () => crypto.randomUUID();

  function mount(el, opts) {
    const packs = (opts.packs || []).map((p) => ({ ...p }));
    const breaks = (opts.breaks || []).map((b) => ({ min_qty: b.min_qty, unit_price: b.unit_price }));
    const cell = 'style="padding:5px 4px;vertical-align:top"';
    const field = (i, key, value, width, type, label) =>
      `<input data-i="${i}" data-k="${key}" type="${type || 'text'}" value="${esc(value ?? '')}" aria-label="${label}" style="width:${width}px;box-sizing:border-box" />`;

    function draw() {
      el.innerHTML = `
        <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px">
          <thead><tr style="text-align:left"><th>Name</th><th>Holds</th><th>Units</th><th>Barcode</th><th>Cost</th><th>Price</th><th>Receive by default</th><th>Sell</th><th></th></tr></thead>
          <tbody>${packs.map((p, i) => `<tr>
            <td ${cell}>${field(i, 'name', p.name, 110, 'text', 'Pack name')}</td>
            <td ${cell}><select data-i="${i}" data-k="inner_pack_uid" aria-label="Holds" style="width:130px"><option value="">single units</option>${packs.filter((o) => o !== p && o.name && o.inner_pack_uid !== p.uid).map((o) => `<option value="${esc(o.uid)}"${o.uid === p.inner_pack_uid ? ' selected' : ''}>${esc(C.plural(o.name, 2))}</option>`).join('')}</select>
              ${p.inner_pack_uid ? `<div style="margin-top:4px">${field(i, 'inner_qty', p.inner_qty, 60, 'number', 'How many inner packs')} per pack</div>` : ''}</td>
            <td ${cell}>${p.inner_pack_uid ? `<strong>${esc(p.units_per_pack || '')}</strong>` : field(i, 'units_per_pack', p.units_per_pack, 64, 'number', 'Units per pack')}</td>
            <td ${cell}>${field(i, 'barcode', p.barcode, 130, 'text', 'Pack barcode')}</td>
            <td ${cell}>${field(i, 'cost', p.cost, 72, 'text', 'Pack cost')}</td>
            <td ${cell}>${field(i, 'price', p.price, 72, 'text', 'Pack price')}${p.price == null || p.price === '' ? `<div style="font-size:11px;opacity:.7">$${C.round2((opts.unitPrice || 0) * (p.units_per_pack || 0)).toFixed(2)} if blank</div>` : ''}</td>
            <td ${cell}><input type="radio" name="packDefault" data-i="${i}" data-k="default" ${p.is_default_receiving ? 'checked' : ''} aria-label="Default for receiving" style="width:auto" /></td>
            <td ${cell}><input type="checkbox" data-i="${i}" data-k="is_sellable" ${p.is_sellable ? 'checked' : ''} aria-label="Can be sold" style="width:auto" /></td>
            <td ${cell}><div style="display:flex;gap:4px">
              <button type="button" class="btn btn-gray rowbtn" style="padding:5px 8px;font-size:12px" data-act="up" data-i="${i}" aria-label="Move up" ${i ? '' : 'disabled'}>↑</button>
              ${opts.printLabel && p.barcode ? `<button type="button" class="btn btn-gray rowbtn" style="padding:5px 8px;font-size:12px" data-act="label" data-i="${i}">Label</button>` : ''}
              <button type="button" class="btn btn-gray rowbtn" style="padding:5px 8px;font-size:12px" data-act="remove" data-i="${i}">Remove</button></div>
              ${p._warn ? `<div role="alert" style="font-size:12px;margin-top:5px;max-width:200px">${esc(p._warn)} <button type="button" class="btn btn-gray rowbtn" style="padding:5px 8px;font-size:12px" data-act="remove-yes" data-i="${i}">Remove anyway</button></div>` : ''}</td>
          </tr>`).join('') || '<tr><td colspan="9" style="padding:14px 4px;opacity:.7">No packs. This item is received and sold one unit at a time.</td></tr>'}</tbody>
        </table></div>
        <button type="button" class="btn btn-gray" data-act="add" style="margin:10px 0 18px">Add pack</button>
        <div style="font-weight:700;margin-bottom:4px">Quantity prices for single units</div>
        <div style="font-size:12px;opacity:.75;margin-bottom:8px">Used when single units are rung up. A pack always uses its own price, so the two never stack.</div>
        ${breaks.map((b, i) => `<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;font-size:13px">Buy <input type="number" data-b="${i}" data-k="min_qty" value="${esc(b.min_qty)}" aria-label="Minimum quantity" style="width:70px" /> or more at $<input type="text" data-b="${i}" data-k="unit_price" value="${esc(b.unit_price)}" aria-label="Unit price" style="width:80px" /> each
          <button type="button" class="btn btn-gray rowbtn" style="padding:5px 8px;font-size:12px" data-act="unbreak" data-i="${i}">Remove</button></div>`).join('')}
        <button type="button" class="btn btn-gray" data-act="break">Add quantity price</button>`;
    }

    // Packs that hold other packs keep a flattened unit count.
    function flatten() {
      for (let pass = 0; pass < packs.length; pass++) {
        for (const p of packs) {
          const inner = p.inner_pack_uid && packs.find((o) => o.uid === p.inner_pack_uid);
          if (inner) p.units_per_pack = (Number(p.inner_qty) || 0) * (Number(inner.units_per_pack) || 0);
          else if (p.inner_pack_uid) { p.inner_pack_uid = null; p.inner_qty = null; }
        }
      }
    }

    el.onchange = (e) => {
      const t = e.target, k = t.dataset.k;
      if (t.dataset.b != null) { breaks[t.dataset.b][k] = t.value; return; }
      const p = packs[t.dataset.i];
      if (!p || !k) return;
      if (k === 'default') packs.forEach((o) => { o.is_default_receiving = o === p; });
      else if (k === 'is_sellable') p.is_sellable = t.checked;
      else if (k === 'inner_pack_uid') { p.inner_pack_uid = t.value || null; p.inner_qty = t.value ? p.inner_qty || 1 : null; }
      else p[k] = t.value;
      flatten();
      draw();
    };
    el.onclick = async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const i = Number(b.dataset.i), act = b.dataset.act;
      if (act === 'add') packs.push({ uid: uuid(), name: packs.length ? '' : 'Case', units_per_pack: '', is_default_receiving: !packs.length, is_sellable: true });
      else if (act === 'up') packs.splice(i - 1, 0, packs.splice(i, 1)[0]);
      else if (act === 'label') return opts.printLabel(packs[i]);
      else if (act === 'break') breaks.push({ min_qty: '', unit_price: '' });
      else if (act === 'unbreak') breaks.splice(i, 1);
      else if (act === 'remove') {
        const used = opts.history ? await opts.history(packs[i].uid) : 0;
        if (used) packs[i]._warn = `Used ${used} ${used === 1 ? 'time' : 'times'} in receiving or sales. Past records keep it, but it can no longer be picked.`;
        else packs.splice(i, 1);
      } else if (act === 'remove-yes') packs.splice(i, 1);
      flatten();
      draw();
    };
    draw();

    return {
      value() {
        const num = (v) => (v === '' || v == null ? null : Number(String(v).replace('$', '')));
        const out = packs.map((p) => ({
          uid: p.uid, name: String(p.name || '').trim(), units_per_pack: Number(p.units_per_pack), barcode: String(p.barcode || '').trim() || null,
          cost: num(p.cost), price: num(p.price), is_default_receiving: !!p.is_default_receiving, is_sellable: !!p.is_sellable,
          inner_pack_uid: p.inner_pack_uid || null, inner_qty: num(p.inner_qty),
        }));
        const br = breaks.filter((b) => b.min_qty !== '' || b.unit_price !== '').map((b) => ({ min_qty: Number(b.min_qty), unit_price: Number(num(b.unit_price) ?? NaN) }));
        const errors = C.validatePacks(out);
        if (br.some((b) => !Number.isInteger(b.min_qty) || b.min_qty < 2 || !(b.unit_price >= 0))) errors.push('Each quantity price needs a whole number of 2 or more and a price');
        return { packs: out, breaks: br, errors };
      },
    };
  }
  // ---- portal pieces: a dialog for one item, bulk CSV import, and a searchable product list. opts.rpc(name, args) calls the server.
  const MESSAGES = {
    barcode_in_use: 'That barcode is already used by another item or pack', units_invalid: 'Units per pack must be a whole number of 2 or more',
    levels_inconsistent: 'A pack made of smaller packs does not add up', product_not_found: 'No item has this barcode', forbidden: 'You do not have access to change packs',
  };
  const explain = (e) => { const m = String((e && e.message) || e); const k = Object.keys(MESSAGES).find((x) => m.includes(x)); return k ? MESSAGES[k] : m; };

  async function openModal(opts) {
    const box = document.createElement('div');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', `Packs: ${opts.item.name}`);
    box.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:1000;padding:16px';
    box.innerHTML = `<div class="card" style="width:min(960px,100%);max-height:90vh;overflow:auto"><div class="h2">Packs: ${esc(opts.item.name)}</div><div data-body>Loading…</div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:18px"><button type="button" class="btn btn-gray" data-close>Cancel</button><button type="button" class="btn" data-save disabled>Save packs</button></div></div>`;
    document.body.appendChild(box);
    const close = () => { document.removeEventListener('keydown', onKey); box.remove(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    box.querySelector('[data-close]').onclick = close;
    const save = box.querySelector('[data-save]');
    let current;
    try { current = await opts.rpc('product_packs_json', { p_barcode: opts.item.barcode }); }
    catch (e) { box.querySelector('[data-body]').textContent = explain(e); return; }
    const editor = mount(box.querySelector('[data-body]'), {
      packs: current.packs, breaks: current.breaks, unitPrice: opts.item.price,
      history: (uid) => (current.packs.some((p) => p.uid === uid) ? opts.rpc('product_pack_history', { p_uid: uid }).catch(() => 0) : 0),
    });
    save.disabled = false;
    save.onclick = async () => {
      const v = editor.value();
      if (v.errors.length) { opts.toast(v.errors[0], true); return; }
      save.disabled = true;
      try {
        await opts.rpc('save_product_packs', { p_barcode: opts.item.barcode, p_packs: v.packs, p_breaks: v.breaks });
        opts.toast('Packs saved. Registers update on their next sync');
        close();
        if (opts.onSaved) opts.onSaved();
      } catch (e) { opts.toast(explain(e), true); save.disabled = false; }
    };
  }

  function pickCsv(opts) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,text/csv';
    input.onchange = async () => {
      if (!input.files[0]) return;
      const { rows, errors } = C.parsePacksCsv(await input.files[0].text());
      let imported = 0;
      for (const code of [...new Set(rows.map((r) => r.item_barcode))]) {
        const list = rows.filter((r) => r.item_barcode === code);
        try {
          const now = await opts.rpc('product_packs_json', { p_barcode: code });
          await opts.rpc('save_product_packs', { p_barcode: code, p_packs: C.mergePacks(now.packs, list), p_breaks: null });
          imported += list.length;
        } catch (e) { errors.push(`${code}: ${explain(e)}`); }
      }
      opts.toast(`Imported ${imported} packs${errors.length ? `. ${errors.length} skipped: ${errors.slice(0, 3).join(' | ')}` : ''}`, errors.length > 0);
      if (opts.onSaved) opts.onSaved();
    };
    input.click();
  }

  function panel(el, opts) {
    let timer, items = [];
    el.innerHTML = `<div class="h2">Products and packs</div>
      <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap"><input type="search" data-q placeholder="Search by name or barcode" aria-label="Search products" style="flex:1;min-width:220px" />
      <button type="button" class="btn btn-gray" data-csv>Import packs (CSV)</button></div>
      <p style="font-size:12px;opacity:.75;margin-bottom:12px">CSV columns: ${esc(C.PACK_CSV_HEADER.split(',').join(', '))}</p><div data-list>Loading…</div>`;
    const list = el.querySelector('[data-list]');
    async function load() {
      const q = el.querySelector('[data-q]').value;
      try { items = await opts.rpc('pack_product_list', { p_search: q || null }); } catch (e) { list.textContent = explain(e); return; }
      if (!list.isConnected || q !== el.querySelector('[data-q]').value) return;
      list.innerHTML = `<table class="grid"><thead><tr><th>Product</th><th>Category</th><th class="num">Price</th><th>Stock, all locations</th><th>Pack structure</th><th></th></tr></thead><tbody>${items.map((i, n) => `<tr>
        <td>${esc(i.name)}</td><td class="muted">${esc(i.category || '—')}</td><td class="num">$${Number(i.price || 0).toFixed(2)}</td><td>${esc(C.formatStock(Number(i.quantity), C.defaultPack(i.packs)))}</td>
        <td class="muted">${esc(C.packStructure(i.packs)) || '—'}</td><td class="num"><button type="button" class="rowbtn" data-edit="${n}">Edit packs</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted" style="padding:24px;text-align:center">No products found.</td></tr>'}</tbody></table>`;
    }
    el.querySelector('[data-q]').oninput = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
    el.querySelector('[data-csv]').onclick = () => pickCsv({ ...opts, onSaved: load });
    list.onclick = (e) => { const b = e.target.closest('[data-edit]'); if (b) openModal({ ...opts, item: items[b.dataset.edit], onSaved: load }); };
    load();
  }
  return { mount, openModal, pickCsv, panel };
})();
