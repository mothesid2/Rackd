// Team panel of the Manager Portal and the Owner Console: people, pay, tax documents, hours, schedule, sales audit, feed, permissions, settings.
// Master copy: shared-ui/team-panel.js (scripts/sync-shared-ui.js copies it into each app). Needs rackd-core.js.
// Every button here is also checked by the server; hiding one is only for tidiness.
window.RackdTeamPanel = (function () {
  const C = window.RackdCore;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const WORDS = {
    forbidden: 'You do not have access to this.', owner_only: 'Only the owner can do this.', reason_required: 'Give a reason for the change.', out_before_in: 'Clock out has to be after clock in.', in_the_future: 'That time is in the future.',
    overlaps_entry: 'This overlaps another time entry.', break_outside_shift: 'The break has to be inside the shift.', cannot_edit_own_time: 'Someone else has to change your own time.', shift_conflict: 'This person already has a shift at that time.',
    shift_times_invalid: 'Check the start and end times.', email_invalid: 'Check the email address.', email_in_use: 'This email belongs to someone else already.', deduction_invalid: 'Every deduction needs a name and an amount. A percentage can be 100 at most.',
    cannot_change_own_pay: 'Someone else has to change your own pay.', pdf_only: 'Choose a PDF file.', file_too_large: 'That file is too large.', week_is_empty: 'This week has no shifts to save.', location_required: 'Choose a store.', name_required: 'Enter a name.',
    trade_closed: 'This trade is closed already.', cannot_approve_own_trade: 'Someone else has to approve your own trade.', employee_not_found: 'This person is no longer on the team.', position_invalid: 'Enter both the latitude and the longitude, or leave both empty.', clock_in_required: 'Enter the clock-in time.', already_clocked_in: 'They were already clocked in.', not_clocked_in: 'They were not clocked in.', already_on_break: 'They were already on a break.', not_on_break: 'They were not on a break.', before_clock_in: 'It is before the clock-in.',
  };
  const words = (e) => { const m = String((e && e.message) || e); return WORDS[m] || (/PGRST202|could not find the function/i.test(m) ? 'The team features are not switched on in the cloud yet (migrations 104 and 105).' : m); };
  const usd = (cents) => (cents == null ? '' : (cents / 100).toLocaleString(undefined, { style: 'currency', currency: 'USD' }));
  const ROLE = { owner: 'Owner', manager: 'Manager', employee: 'Employee' }, APP = { active: 'Uses the app', invited: 'Invited', off: 'Access off', none: 'No access' };
  const FLAGS = { offline: 'Saved offline', clock_skew: 'Phone clock was off', away: 'Away from the store', forgotten: 'No clock-out yet', double_open: 'Two open entries' };

  function mount(el, opts) {
    let me, tab = opts.tab || 'people', at = null, week = null, alive = true;
    const { rpc, toast } = opts;
    const can = (k) => me.permissions[k] === true, owner = () => me.role === 'owner', tz = () => me.timezone;
    const day = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz() }), time = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: tz() });
    const date = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const utc = (d, t) => new Date(C.zonedToUtc(d, t, tz())).toISOString();
    const label = (text, input, hint) => `<div class="fg"><label${text ? '' : ' style="font-size:13px;text-transform:none;letter-spacing:0;color:var(--ink)"'}>${text ? esc(text) + '<br>' : ''}${input}</label>${hint ? `<div class="muted" style="font-size:12px;margin-top:4px">${esc(hint)}</div>` : ''}</div>`;
    const options = (list, value) => list.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(value ?? '') ? ' selected' : ''}>${esc(t)}</option>`).join('');
    const places = (v) => options(me.locations.map((l) => [l.id, l.name]), v);
    const tabs = () => [['people', 'People', true], ['hours', 'Hours', true], ['schedule', 'Schedule', true], ['sales', 'Sales audit', can('view_sales_audit')], ['feed', 'Team feed', true], ['permissions', 'Permissions', owner()], ['settings', 'Settings', owner()]].filter((t) => t[2]);
    const RENDER = { people, hours, schedule, sales, feed, permissions, settings };
    const act = async (btn, fn) => { if (btn) btn.disabled = true; try { return await fn(); } catch (e) { toast(words(e), true); return undefined; } finally { if (btn) btn.disabled = false; } };

    async function show(next) {
      if (next) tab = next;
      el.innerHTML = `<div class="row" role="tablist" style="gap:6px;flex-wrap:wrap;margin-bottom:16px">${tabs().map(([k, t]) => `<button class="btn${k === tab ? ' btn-accent' : ''}" role="tab" aria-selected="${k === tab}" data-tp="${k}">${t}</button>`).join('')}</div><div id="tpBody"><div class="spin">Loading…</div></div>`;
      el.querySelectorAll('[data-tp]').forEach((b) => b.addEventListener('click', () => show(b.dataset.tp)));
      const box = el.querySelector('#tpBody'), body = () => box;          // a slow tab that finishes after another was opened writes into its own, detached box
      try { await RENDER[tab](body); } catch (e) { box.innerHTML = `<div class="card">${esc(words(e))}</div>`; }
    }
    /** A dialog with a form. save(form values, element) returns false to stay open. */
    function dialog(title, html, save, saveText = 'Save') {
      const d = document.createElement('dialog');
      d.style.cssText = 'margin:auto;border:1px solid var(--line);border-radius:10px;padding:20px;width:min(560px,94vw);max-height:88vh;background:var(--panel);color:var(--ink)';
      d.innerHTML = `<form method="dialog"><h3 style="margin-bottom:14px">${esc(title)}</h3>${html}<div role="alert" class="tp-err" style="color:var(--bad);margin:8px 0"></div><div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button type="button" class="btn" data-x>${save ? 'Cancel' : 'Close'}</button>${save ? `<button class="btn btn-accent" data-ok>${esc(saveText)}</button>` : ''}</div></form>`;
      const close = () => d.close();
      d.addEventListener('close', () => d.remove());
      d.querySelector('[data-x]').addEventListener('click', close);
      d.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault(); if (!save) return close();
        const ok = d.querySelector('[data-ok]'); ok.disabled = true;
        try { if ((await save(Object.fromEntries(new FormData(e.target)), d)) !== false) close(); } catch (x) { d.querySelector('.tp-err').textContent = words(x); } finally { ok.disabled = false; }
      });
      document.body.appendChild(d); d.showModal();
      return d;
    }
    const download = (name, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };

    // ------------------------------------------------------------ people
    async function people(body) {
      const list = await rpc('ta_people', {});
      body().innerHTML = `<table class="grid"><thead><tr><th>Name</th><th>Role</th><th>Staff app</th><th>Now</th>${can('view_pay_rates') ? '<th class="num" style="text-align:right">Hourly rate</th><th>Type</th>' : ''}<th></th></tr></thead><tbody>${list.map((p, i) => `<tr${p.active === false ? ' style="opacity:.6"' : ''}>
        <td>${esc(p.name)}</td><td>${ROLE[p.role]}</td><td>${p.active === false ? 'Left the team' : APP[p.app] || APP.none}${p.email ? `<div class="muted" style="font-size:12px">${esc(p.email)}</div>` : ''}</td><td>${p.clocked_in ? 'Clocked in' : ''}</td>
        ${can('view_pay_rates') ? `<td class="num">${usd(p.pay && p.pay.hourly_rate_cents) || '<span class="muted">Not set</span>'}</td><td>${p.pay && p.pay.worker_type === '1099' ? '1099' : 'W-2'}</td>` : ''}
        <td class="num">${can('edit_pay_rates') ? `<button class="rowbtn" data-pay="${i}">Pay</button> ` : ''}${owner() ? `<button class="rowbtn" data-docs="${i}">Tax documents</button> ` : ''}${p.active !== false && (owner() || p.role === 'employee') && p.uid !== me.uid ? `<button class="rowbtn" data-app="${i}">App access</button>` : ''}</td></tr>`).join('')}</tbody></table>
        ${owner() ? '<div style="margin-top:14px"><button class="btn" id="tpDocLog">Who opened tax documents</button></div>' : ''}<p class="muted" style="font-size:12px;margin-top:12px">Add or remove people under ${esc(opts.staffPlace || 'Staff')}. Hours and documents of someone who left are kept for ${me.settings.retention_years} years.</p>`;
      const on = (a, f) => body().querySelectorAll(`[data-${a}]`).forEach((b) => b.addEventListener('click', () => act(b, () => f(list[b.dataset[a]]))));
      on('pay', pay); on('docs', docs); on('app', access);
      const log = body().querySelector('#tpDocLog');
      if (log) log.addEventListener('click', () => act(log, async () => { const rows = await rpc('ta_doc_log', {}); dialog('Tax document log', `<table class="grid"><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${day(r.at)} ${time(r.at)}</td><td>${esc(r.by)}</td><td>${{ open: 'Opened', upload: 'Uploaded', remove: 'Removed' }[r.action] || esc(r.action)} ${esc(r.year)} ${r.type === 'w2' ? 'W-2' : '1099'} of ${esc(r.employee_name)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Nothing yet.</td></tr>'}</tbody></table>`); }));
    }
    function pay(p) {
      const v = p.pay || {}, row = (x = {}) => `<div class="row tp-ded" style="gap:6px;margin-bottom:6px"><input aria-label="Deduction name" placeholder="Name" value="${esc(x.name)}" style="flex:2"><select aria-label="Kind" style="flex:1">${options([['flat', '$ each period'], ['percent', '% of gross']], x.kind)}</select><input aria-label="Amount" type="number" step="0.01" min="0" value="${esc(x.amount)}" style="width:90px"><button type="button" class="rowbtn" data-del>Remove</button></div>`;
      const d = dialog(`Pay for ${p.name}`, `<div class="row" style="gap:12px;flex-wrap:wrap">${label('Hourly rate ($)', `<input name="rate" type="number" step="0.01" min="0" value="${v.hourly_rate_cents == null ? '' : v.hourly_rate_cents / 100}">`)}${label('Worker type', `<select name="type">${options([['w2', 'W-2 employee'], ['1099', '1099 contractor']], v.worker_type)}</select>`)}${label('Overtime (time and a half)', `<select name="ot">${options([['none', 'No overtime'], ['weekly_over_40', 'Over 40 hours a week'], ['daily_over_8', 'Over 8 hours a day']], v.overtime_rule || 'weekly_over_40')}</select>`)}</div>
        ${label('', `<input type="checkbox" name="show" style="width:auto" ${v.show_pay === false ? '' : 'checked'}> This person can see their estimated pay in the app`)}
        <div style="font-weight:600;margin-bottom:6px">Estimated deductions</div><div id="tpDed">${(v.deductions || []).map(row).join('')}</div><button type="button" class="rowbtn" data-add>Add a deduction</button><p class="muted" style="font-size:12px;margin-top:10px">You enter these yourself. Rackd does not work out taxes or withholding. ${esc(C.PAY_DISCLAIMER)}</p>`,
      async (f, box) => {
        const deductions = [...box.querySelectorAll('.tp-ded')].map((r) => { const [n, k, a] = r.querySelectorAll('input,select'); return { name: n.value.trim(), kind: k.value, amount: Number(a.value || 0) }; });
        await rpc('ta_pay_save', { p_employee: p.uid, p_patch: { hourly_rate_cents: f.rate === '' ? null : Math.round(Number(f.rate) * 100), worker_type: f.type, overtime_rule: f.ot, show_pay: !!f.show, deductions } });
        toast('Pay saved'); await show();
      });
      d.addEventListener('click', (e) => { if (e.target.closest('[data-add]')) d.querySelector('#tpDed').insertAdjacentHTML('beforeend', row()); else if (e.target.closest('[data-del]')) e.target.closest('.tp-ded').remove(); });
    }
    function access(p) {
      if (p.app === 'active') return dialog(`App access for ${p.name}`, `<p>${esc(p.name)} signs in with ${esc(p.email)}. Turning access off signs out all of their devices. Their hours and documents stay.</p>`, async () => { await rpc('ta_account_set', { p_employee: p.uid, p_active: false }); toast('App access is off'); await show(); }, 'Turn off access');
      return dialog(`Invite ${p.name}`, `${label('Email', `<input name="email" type="email" required value="${esc(p.email)}">`)}<p class="muted" style="font-size:12px">You get a code to give to ${esc(p.name)}. It works once, for 7 days, and only with this email.</p>`, async (f, box) => {
        const r = await rpc('ta_invite', { p_employee: p.uid, p_email: f.email });
        box.querySelector('form').innerHTML = `<h3>Invite code</h3><p style="font:700 24px ui-monospace,monospace;margin:14px 0;user-select:all">${esc(r.code)}</p><p>${esc(p.name)} opens Rackd Staff, chooses “I have an invite code” and enters it with ${esc(r.email)}.</p><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" value="x" type="button" onclick="this.closest('dialog').close()">Close</button></div>`;
        void show(); return false;
      }, 'Make invite code');
    }
    async function docs(p) {
      const list = await rpc('ta_docs', { p_employee: p.uid }), y = new Date().getFullYear() - 1;
      const d = dialog(`Tax documents for ${p.name}`, `<ul style="list-style:none;padding:0;margin:0 0 14px">${list.map((x) => `<li class="row" style="justify-content:space-between;padding:6px 0">${x.type === 'w2' ? 'W-2' : '1099'} for ${x.year}, uploaded ${day(x.uploaded_at)} <button type="button" class="rowbtn" data-rm="${esc(x.id)}">Remove</button></li>`).join('') || '<li class="muted">No documents yet.</li>'}</ul>
        <div class="row" style="gap:12px">${label('Year', `<input name="year" type="number" min="2000" max="2100" value="${y}" required>`)}${label('Form', `<select name="type">${options([['w2', 'W-2'], ['1099', '1099']], p.pay && p.pay.worker_type)}</select>`)}</div>${label('PDF from your payroll provider', '<input type="file" id="tpPdf" accept="application/pdf" required>')}<p class="muted" style="font-size:12px">Only ${esc(p.name)} and owners can open it. Each time someone does, it is logged.</p>`,
      async (f, box) => {
        const file = box.querySelector('#tpPdf').files[0]; if (!file) return false;
        if (file.size > 10 * 1024 * 1024) throw new Error('file_too_large');
        const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(file); });
        await opts.staffApp('upload_doc', { employee_uid: p.uid, year: Number(f.year), type: f.type, file: data }); toast('Document added');
      }, 'Upload');
      d.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.sure) act(b, async () => { await rpc('ta_doc_remove', { p_id: b.dataset.rm }); toast('Document removed'); d.close(); }); else { b.dataset.sure = 1; b.textContent = 'Remove for good?'; } }));
    }

    // ------------------------------------------------------------ hours
    async function hours(body) {
      const s = me.settings, today = C.localDate(Date.now(), tz()), period = C.payPeriod(at || today, s.pay_period_type, s.pay_period_anchor), r = C.fetchRange(period, tz(), s.pay_period_type, s.pay_period_anchor), edit = can('edit_time_entries');
      const [staff, entries, review, edits] = await Promise.all([rpc('ta_people', {}), rpc('ta_time_entries', { p_start: r.from, p_end: r.to, p_all: true }), edit ? rpc('ta_time_review', {}) : { punches: [], entries: [] }, edit ? rpc('ta_time_edits', { p_start: utc(period.start, '00:00'), p_end: new Date(Date.now() + 864e5).toISOString() }) : []]);
      const list = staff.map((p) => { const mine = entries.filter((e) => e.employee_uid === p.uid), rules = { tz: tz(), overtime: (p.pay && p.pay.overtime_rule) || 'weekly_over_40', type: s.pay_period_type, anchor: s.pay_period_anchor, rateCents: p.pay ? p.pay.hourly_rate_cents : null, deductions: p.pay ? p.pay.deductions : [] }; return { p, mine, rules, sum: C.summarize(mine, period, rules) }; }).filter((x) => x.mine.length || x.p.active !== false);
      const paid = list.some((x) => x.sum.grossCents != null), inside = (e) => { const d = C.localDate(e.clock_in, tz()); return d >= period.start && d < period.end; };
      body().innerHTML = `<div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px"><div><button class="rowbtn" data-go="-1">Earlier</button> <strong>${date(period.start)} to ${date(C.addDays(period.end, -1))}</strong> <button class="rowbtn" data-go="1" ${period.end > today ? 'disabled' : ''}>Later</button></div><div><button class="btn" id="tpCsv">Export hours (CSV)</button>${edit ? ' <button class="btn" id="tpAdd">Add an entry</button>' : ''}</div></div>
        ${review.punches.length + review.entries.length ? `<div class="card" style="margin-bottom:14px"><strong>Needs a look</strong><ul style="margin:8px 0 0 18px">${review.entries.map((e, i) => `<li>${esc(e.employee_name)}, ${day(e.clock_in)} ${time(e.clock_in)}: ${(e.flags || []).map((f) => FLAGS[f] || f).join(', ')} <button class="rowbtn" data-fix="${i}">Fix</button></li>`).join('')}${review.punches.map((p) => `<li>${esc(p.employee_name)}: a ${p.action === 'in' ? 'clock-in' : p.action === 'out' ? 'clock-out' : 'break'} saved offline on ${day(p.at)} at ${time(p.at)} was not used. ${esc(words(p.problem))} <button class="rowbtn" data-done="${esc(p.uid)}">Done</button></li>`).join('')}</ul></div>` : ''}
        <table class="grid"><thead><tr><th>Name</th><th class="num" style="text-align:right">Hours</th><th class="num" style="text-align:right">Overtime</th>${paid ? '<th class="num" style="text-align:right">Estimated gross</th>' : ''}</tr></thead><tbody>${list.map((x) => `<tr><td>${esc(x.p.name)}</td><td class="num">${C.formatHours(x.sum.ms)}</td><td class="num">${x.sum.overtimeMs ? C.formatHours(x.sum.overtimeMs) : ''}</td>${paid ? `<td class="num">${usd(x.sum.grossCents)}</td>` : ''}</tr>`).join('')}</tbody></table>
        <h3 style="margin:20px 0 8px">Entries</h3><table class="grid"><thead><tr><th>Name</th><th>In</th><th>Out</th><th>Breaks</th><th>Notes</th><th></th></tr></thead><tbody>${entries.map((e, i) => (inside(e) ? `<tr><td>${esc(e.employee_name)}</td><td>${day(e.clock_in)} ${time(e.clock_in)}</td><td>${e.clock_out ? time(e.clock_out) : 'Still in'}</td><td>${(e.breaks || []).map((b) => `${time(b.start)} to ${b.end ? time(b.end) : 'now'}`).join(', ')}</td><td class="muted">${[e.edited && 'Edited by manager', ...(e.flags || []).map((f) => FLAGS[f] || f), esc(e.notes)].filter(Boolean).join(', ')}</td><td class="num">${edit && (owner() || e.employee_uid !== me.uid) ? `<button class="rowbtn" data-edit="${i}">Change</button>` : ''}</td></tr>` : '')).join('') || '<tr><td colspan="6" class="muted">No entries in this period.</td></tr>'}</tbody></table>
        ${edits.length ? `<h3 style="margin:20px 0 8px">Changes made</h3><table class="grid"><thead><tr><th>When</th><th>By</th><th>Entry of</th><th>Before</th><th>After</th><th>Reason</th></tr></thead><tbody>${edits.map((x) => `<tr><td>${day(x.edited_at)} ${time(x.edited_at)}</td><td>${esc(x.edited_by_name)}</td><td>${esc(x.employee_name)}</td><td>${span(x.old_value)}</td><td>${span(x.new_value)}</td><td>${esc(x.reason)}</td></tr>`).join('')}</tbody></table>` : ''}
        <p class="muted" style="font-size:12px;margin-top:14px">${esc(C.PAY_DISCLAIMER)}</p>`;
      const b = body();
      b.querySelectorAll('[data-go]').forEach((x) => x.addEventListener('click', () => { at = x.dataset.go === '1' ? period.end : C.shiftPeriod(period, -1, s.pay_period_type, s.pay_period_anchor).start; void show(); }));
      b.querySelector('#tpCsv').addEventListener('click', () => download(`hours-${period.start}.csv`, C.hoursCsv(list.map((x) => ({ name: x.p.name, entries: x.mine, rules: x.rules })), period)));
      if (b.querySelector('#tpAdd')) b.querySelector('#tpAdd').addEventListener('click', () => entry({}, staff.filter((p) => p.active !== false)));
      b.querySelectorAll('[data-edit]').forEach((x) => x.addEventListener('click', () => entry(entries[x.dataset.edit])));
      b.querySelectorAll('[data-fix]').forEach((x) => x.addEventListener('click', () => entry(review.entries[x.dataset.fix])));
      b.querySelectorAll('[data-done]').forEach((x) => x.addEventListener('click', () => act(x, async () => { await rpc('ta_punch_resolve', { p_uid: x.dataset.done }); await show(); })));
    }
    const span = (v) => (!v || !v.clock_in ? (v && v.deleted ? 'Removed' : '') : `${day(v.clock_in)} ${time(v.clock_in)} to ${v.clock_out ? time(v.clock_out) : 'open'}`);
    function entry(e, staff) {
      const p = (iso) => (iso ? [C.localDate(iso, tz()), C.localTime(iso, tz())] : [e.clock_in ? C.localDate(e.clock_in, tz()) : '', '']), [d1, t1] = p(e.clock_in), [d2, t2] = p(e.clock_out);
      const row = (b = {}) => `<div class="row tp-br" style="gap:6px;margin-bottom:6px;align-items:center"><input type="time" aria-label="Break start" value="${b.start ? p(b.start)[1] : ''}"> to <input type="time" aria-label="Break end" value="${b.end ? p(b.end)[1] : ''}"><button type="button" class="rowbtn" data-del>Remove</button></div>`;
      const d = dialog(e.uid ? `Change entry for ${e.employee_name}` : 'Add an entry', `${e.uid ? '' : `<div class="row" style="gap:12px">${label('Person', `<select name="who">${options(staff.map((x) => [x.uid, x.name]))}</select>`)}${label('Store', `<select name="loc">${places()}</select>`)}</div>`}
        <div class="row" style="gap:12px">${label('Clock in', `<input type="date" name="d1" value="${d1}" required>`)}${label('Time', `<input type="time" name="t1" value="${t1}" required>`)}</div><div class="row" style="gap:12px">${label('Clock out', `<input type="date" name="d2" value="${d2}">`)}${label('Time', `<input type="time" name="t2" value="${t2}">`)}</div>
        <div id="tpBr">${(e.breaks || []).map(row).join('')}</div><button type="button" class="rowbtn" data-add>Add a break</button><div style="height:10px"></div>${label('Reason', '<input name="reason" minlength="3" required>', 'Kept with the change. The employee sees that this entry was edited.')}${e.uid ? label('', '<input type="checkbox" name="del" style="width:auto"> Remove this entry') : ''}`,
      async (f, box) => {
        const start = utc(f.d1, f.t1), on = (t) => { let x = utc(f.d1, t); if (x < start) x = utc(C.addDays(f.d1, 1), t); return x; };       // a break after midnight belongs to the next day
        const breaks = [...box.querySelectorAll('.tp-br')].map((r) => [...r.querySelectorAll('input')].map((i) => i.value)).filter((b) => b[0] && b[1]).map((b) => ({ start: on(b[0]), end: on(b[1]) }));
        await rpc('ta_entry_edit', { p_uid: e.uid || null, p_reason: f.reason, p_employee: e.employee_uid || f.who, p_location: e.location_id || f.loc, p_delete: !!f.del, p_clock_in: start, p_clock_out: f.t2 ? utc(f.d2 || f.d1, f.t2) : null, p_breaks: breaks });
        toast('Saved. The registers get it on their next sync.'); await show();
      });
      d.addEventListener('click', (x) => { if (x.target.closest('[data-add]')) d.querySelector('#tpBr').insertAdjacentHTML('beforeend', row()); else if (x.target.closest('[data-del]')) x.target.closest('.tp-br').remove(); });
    }

    // ------------------------------------------------------------ schedule
    async function schedule(body) {
      const s = me.settings, today = C.localDate(Date.now(), tz()); week = week || C.workWeekStart(today, s.pay_period_type, s.pay_period_anchor);
      const days = [0, 1, 2, 3, 4, 5, 6].map((n) => C.addDays(week, n)), build = can('manage_schedule');
      const [sc, staff, templates] = await Promise.all([rpc('ta_schedule', { p_start: utc(week, '00:00'), p_end: utc(C.addDays(week, 7), '00:00') }), rpc('ta_people', {}), build ? rpc('ta_templates', {}) : []]);
      const on = staff.filter((p) => p.active !== false), rows = [...on.map((p) => [p.uid, p.name]), [null, 'Open shifts']], waiting = sc.trades.filter((t) => t.status === 'accepted');
      body().innerHTML = `<div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px"><div><button class="rowbtn" data-go="-7">Earlier</button> <strong>${date(week)} to ${date(days[6])}</strong> <button class="rowbtn" data-go="7">Later</button></div>
        ${build ? `<div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn btn-accent" id="tpShift">Add shift</button><button class="btn" id="tpSaveT">Save week as template</button>${templates.length ? `<select id="tpT" aria-label="Template" style="width:auto">${options(templates.map((t) => [t.uid, `${t.name} (${t.shifts})`]))}</select><button class="btn" id="tpUseT">Fill this week</button><button class="btn" id="tpDelT">Delete template</button>` : ''}</div>` : ''}</div>
        ${waiting.length ? `<div class="card" style="margin-bottom:14px"><strong>Trades waiting for you</strong>${waiting.map((t) => { const p2 = t.swap_start ? `, in exchange for ${day(t.swap_start)}, ${time(t.swap_start)} to ${time(t.swap_end)}` : ''; return `<div style="padding:10px 0">${day(t.start)}, ${time(t.start)} to ${time(t.end)}${p2}. ${esc(t.requested_by_name)} is offering this shift. ${esc(t.accepted_by_name)} accepted.${(t.warnings || []).map((w) => `<div role="alert" style="color:var(--warn)">${esc(WARN[w] || w)}</div>`).join('')}${can('approve_shift_trades') ? `<div style="margin-top:6px"><button class="rowbtn" data-yes="${esc(t.uid)}" ${(t.warnings || []).length ? 'disabled' : ''}>Approve</button> <button class="rowbtn" data-no="${esc(t.uid)}">Decline</button></div>` : ''}</div>`; }).join('')}</div>` : ''}
        <div style="overflow-x:auto"><table class="grid"><thead><tr><th></th>${days.map((d) => `<th>${new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' })} ${Number(d.slice(8))}</th>`).join('')}</tr></thead><tbody>${rows.map(([uid, name]) => `<tr><td>${esc(name)}</td>${days.map((d) => `<td style="vertical-align:top;min-width:92px">${sc.shifts.map((x, i) => ((x.employee_uid || null) === uid && C.localDate(x.start, tz()) === d ? `<button class="rowbtn" style="display:block;width:100%;text-align:left;margin-bottom:4px;white-space:normal" data-shift="${i}" ${build ? '' : 'disabled'}>${time(x.start)} to ${time(x.end)}${x.role ? `<br><span class="muted">${esc(x.role)}</span>` : ''}</button>` : '')).join('')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      const b = body(), q = (id) => b.querySelector(id);
      b.querySelectorAll('[data-go]').forEach((x) => x.addEventListener('click', () => { week = C.addDays(week, Number(x.dataset.go)); void show(); }));
      b.querySelectorAll('[data-shift]').forEach((x) => x.addEventListener('click', () => shift(sc.shifts[x.dataset.shift], on)));
      for (const [k, ok] of [['yes', true], ['no', false]]) b.querySelectorAll(`[data-${k}]`).forEach((x) => x.addEventListener('click', () => act(x, async () => { const r = await rpc('ta_trade_decide', { p_trade: x.dataset[k], p_approve: ok }); toast(r && r.ok === false ? 'Not approved: check the warning.' : ok ? 'Trade approved' : 'Trade declined', !!(r && r.ok === false)); await show(); })));
      if (!build) return;
      q('#tpShift').addEventListener('click', () => shift({ day: today >= week && today <= days[6] ? today : week }, on));
      q('#tpSaveT').addEventListener('click', () => dialog('Save this week as a template', label('Name', '<input name="name" maxlength="60" required>'), async (f) => { await rpc('ta_template_save', { p_name: f.name, p_week: week }); toast('Template saved'); await show(); }));
      if (templates.length) {
        q('#tpUseT').addEventListener('click', (e) => act(e.target, async () => { const r = await rpc('ta_template_apply', { p_uid: q('#tpT').value, p_week: week }); toast(`${r.added} shifts added${r.skipped ? `, ${r.skipped} skipped because of conflicts` : ''}`); await show(); }));
        q('#tpDelT').addEventListener('click', () => { const t = templates.find((x) => x.uid === q('#tpT').value); dialog('Delete template', `<p>Delete “${esc(t.name)}”? Shifts already on the schedule stay.</p>`, async () => { await rpc('ta_template_delete', { p_uid: t.uid }); await show(); }, 'Delete'); });
      }
    }
    const WARN = { overlap: 'Not possible: someone would work two shifts at once.', overtime: 'Not possible: someone would go into overtime.' };
    function shift(x, staff) {
      const a = x.start ? [C.localDate(x.start, tz()), C.localTime(x.start, tz()), C.localTime(x.end, tz())] : [x.day, '09:00', '17:00'];
      dialog(x.uid ? 'Change shift' : 'Add shift', `<div class="row" style="gap:12px;flex-wrap:wrap">${label('Person', `<select name="who">${options([['', 'Open shift'], ...staff.map((p) => [p.uid, p.name])], x.employee_uid)}</select>`)}${label('Store', `<select name="loc">${places(x.location_id)}</select>`)}</div><div class="row" style="gap:12px">${label('Date', `<input type="date" name="d" value="${a[0]}" required>`)}${label('Start', `<input type="time" name="s" value="${a[1]}" required>`)}${label('End', `<input type="time" name="e" value="${a[2]}" required>`)}</div>
        ${label('Role', `<input name="role" maxlength="60" value="${esc(x.role)}">`)}${label('Notes', `<input name="notes" maxlength="300" value="${esc(x.notes)}">`)}${x.uid ? label('', '<input type="checkbox" name="del" style="width:auto"> Remove this shift') : ''}`, async (f) => {
        if (f.del) await rpc('ta_shift_delete', { p_uid: x.uid });
        else await rpc('ta_shift_save', { p_uid: x.uid || null, p_location: f.loc, p_start: utc(f.d, f.s), p_end: utc(f.e <= f.s ? C.addDays(f.d, 1) : f.d, f.e), p_employee: f.who || null, p_role: f.role, p_notes: f.notes });
        toast('Schedule updated'); await show();
      });
    }

    // ------------------------------------------------------------ sales audit (read only)
    let audit = null, auditPlace = '';
    async function sales(body) {
      const today = C.localDate(Date.now(), tz()); audit = audit || today;
      const rows = await rpc('ta_sales', { p_from: audit, p_to: audit, p_location: auditPlace || null }), s = C.combineSales(rows), m = (n) => usd(Math.round(n * 100)), T = s.totals;
      const EVENT = { refund: 'Refund', void: 'Voided sale', no_sale: 'Drawer opened, no sale', cash_drop: 'Cash drop' }, NAME = { gross: 'Gross sales', discounts: 'Discounts', net: 'Net sales', tax: 'Tax', total: 'Total', cash: 'Cash', card: 'Card', split: 'Split', online: 'Online', count: 'Transactions' };
      const table = (h, r) => `<table class="grid" style="margin-bottom:16px"><thead><tr>${h.map((x, i) => `<th${i ? ' class="num" style="text-align:right"' : ''}>${x}</th>`).join('')}</tr></thead><tbody>${r.map((x) => `<tr>${x.map((y, i) => `<td${i ? ' class="num"' : ''}>${esc(y)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      body().innerHTML = `<div class="row" style="gap:8px;margin-bottom:12px;align-items:center;flex-wrap:wrap"><button class="btn" data-d="${today}">Today</button><button class="btn" data-d="${C.addDays(today, -1)}">Yesterday</button><input type="date" id="tpD" aria-label="Date" value="${audit}" max="${today}" style="width:auto">${me.locations.length > 1 ? `<select id="tpL" aria-label="Store" style="width:auto"><option value="">All stores</option>${places(auditPlace)}</select>` : ''}<span class="muted">${rows.length ? `Last synced ${day(s.synced_at)} ${time(s.synced_at)}` : ''}</span></div>
        ${!rows.length ? '<div class="card">No register has sent sales for this day.</div>' : `<div class="kpi-row">${[['Net sales', m(T.net)], ['Tax', m(T.tax)], ['Total', m(T.total)], ['Transactions', T.count], ['Average sale', m(s.avg_ticket)]].map(([k, v]) => `<div class="kpi"><div class="lbl">${k}</div><div class="val">${v}</div></div>`).join('')}</div>
        ${table(['Totals', 'Amount'], [['Gross sales', m(T.gross)], ['Discounts', '-' + m(T.discounts)], ['Cash', m(T.cash)], ['Card', m(T.card)], ['Split', m(T.split)], ['Online', m(T.online)], [`Refunds (${s.refunds.count})`, m(s.refunds.amount)], [`Voided sales (${s.voids.count})`, m(s.voids.amount)], ['Drawer opened, no sale', s.no_sales], [`Cash drops (${s.cash_drops.count})`, m(s.cash_drops.amount)]])}
        ${s.z.map((z) => `<div class="card" style="margin-bottom:10px">Z report at ${time(z.generated_at)}, total ${m(z.printed.total)}. ${!z.comparable ? 'It covers every register of the store, so it is not compared here.' : z.differences.length ? `<strong style="color:var(--bad)">Does not match the sales on file:</strong> ${z.differences.map((x) => `${NAME[x.key]} printed ${x.key === 'count' ? x.printed : m(x.printed)}, on file ${x.key === 'count' ? x.on_file : m(x.on_file)}`).join('; ')}` : 'Matches the sales on file.'}</div>`).join('')}
        ${s.events.length ? `<table class="grid" style="margin:16px 0"><thead><tr><th>Time</th><th>What</th><th>Who</th><th class="num" style="text-align:right">Amount</th><th>Note</th></tr></thead><tbody>${s.events.map((e) => `<tr><td>${time(e.at)}</td><td>${EVENT[e.kind]}</td><td>${esc(e.by)}</td><td class="num">${e.amount ? m(e.amount) : ''}</td><td>${esc(e.note)}</td></tr>`).join('')}</tbody></table>` : ''}
        ${table(['Category', 'Units', 'Sales'], s.by_category.map((c) => [c.category, c.qty, m(c.revenue)]))}${table(['Hour', 'Transactions', 'Sales'], s.by_hour.map((h) => [new Date(Date.UTC(2020, 0, 1, h.hour)).toLocaleTimeString(undefined, { hour: 'numeric', timeZone: 'UTC' }), h.count, m(h.revenue)]))}`}`;
      const b = body(); b.querySelectorAll('[data-d]').forEach((x) => x.addEventListener('click', () => { audit = x.dataset.d; void show(); }));
      b.querySelector('#tpD').addEventListener('change', (e) => { if (e.target.value) { audit = e.target.value; void show(); } }); if (b.querySelector('#tpL')) b.querySelector('#tpL').addEventListener('change', (e) => { auditPlace = e.target.value; void show(); });
    }

    // ------------------------------------------------------------ feed: channels and reports
    async function feed(body) {
      const [channels, reports] = await Promise.all([rpc('ta_feed_channels', {}), rpc('ta_feed_reports', { p_resolve: null })]), list = channels.filter((c) => c.kind !== 'dm');
      body().innerHTML = `<h3 style="margin-bottom:8px">Reported posts</h3>${reports.map((r) => `<div class="card" style="margin-bottom:10px"><strong>${esc(r.author_name)}</strong><p style="margin:6px 0">${esc(r.body)}</p><p class="muted">Reported: ${r.reasons.map(esc).join('; ')}</p><div style="margin-top:8px">${r.hidden ? '' : `<button class="rowbtn" data-hide="${esc(r.post_id)}">Hide post</button> `}<button class="rowbtn" data-keep="${esc(r.post_id)}">${r.hidden ? 'Done' : 'Keep post'}</button></div></div>`).join('') || '<div class="card">Nothing to review.</div>'}
        <h3 style="margin:20px 0 8px">Channels</h3><table class="grid"><tbody>${list.map((c, i) => `<tr><td>${esc(c.name)}</td><td class="muted">${c.kind === 'managers' ? 'Managers and owners only' : 'Managers post, everyone reads and replies'}</td><td class="num">${owner() ? `<button class="rowbtn" data-ch="${i}">Change</button>` : ''}</td></tr>`).join('')}</tbody></table>${owner() ? '<button class="btn" id="tpCh" style="margin-top:12px">Add a channel</button>' : ''}`;
      const b = body();
      b.querySelectorAll('[data-hide]').forEach((x) => x.addEventListener('click', () => act(x, async () => { await rpc('ta_feed_action', { p_post: x.dataset.hide, p_action: 'hide', p_reason: 'Reported' }); await rpc('ta_feed_reports', { p_resolve: x.dataset.hide }); await show(); })));
      b.querySelectorAll('[data-keep]').forEach((x) => x.addEventListener('click', () => act(x, async () => { await rpc('ta_feed_reports', { p_resolve: x.dataset.keep }); await show(); })));
      const channel = (c) => dialog(c ? 'Change channel' : 'Add a channel', `${label('Name', `<input name="name" maxlength="40" required value="${esc(c && c.name)}">`)}${c && c.kind === 'custom' ? label('', '<input type="checkbox" name="off" style="width:auto"> Remove this channel') : ''}`, async (f) => { await rpc('ta_channel_save', { p_id: c ? c.id : null, p_name: f.name, p_active: !f.off }); await show(); });
      b.querySelectorAll('[data-ch]').forEach((x) => x.addEventListener('click', () => channel(list[x.dataset.ch]))); if (b.querySelector('#tpCh')) b.querySelector('#tpCh').addEventListener('click', () => channel(null));
    }

    // ------------------------------------------------------------ permissions (owner)
    let person = '';
    async function permissions(body) {
      const p = await rpc('ta_permissions', {}), staff = p.people.filter((x) => x.role !== 'owner'), one = staff.find((x) => x.uid === person), named = C.TEAM_PERMISSIONS;
      const box = (role, k) => { const n = role === 'employee' && k.managers_only; return `<td style="text-align:center">${n ? '<span class="muted" title="Never available to employees">No</span>' : `<input type="checkbox" style="width:auto" aria-label="${ROLE[role]}: ${esc(k.label)}" data-role="${role}" data-key="${k.key}" ${p.roles[role][k.key] ? 'checked' : ''}>`}</td>`; };
      body().innerHTML = `<p class="muted" style="margin-bottom:12px">These apply on the registers, in this portal and in the staff app. Owners can do everything. Offline registers follow a change after their next sync.</p>
        <table class="grid"><thead><tr><th>Permission</th><th style="text-align:center">Managers</th><th style="text-align:center">Employees</th>${one ? `<th>${esc(one.name)}</th>` : ''}</tr></thead><tbody>${named.map((k) => `<tr><td>${esc(k.label)}</td>${box('manager', k)}${box('employee', k)}${one ? `<td>${one.role === 'employee' && k.managers_only ? '<span class="muted">No</span>' : `<select data-key="${k.key}" data-one aria-label="${esc(one.name)}: ${esc(k.label)}" style="width:auto">${options([['', `Same as ${ROLE[one.role].toLowerCase()}s`], ['true', 'Yes'], ['false', 'No']], one.own[k.key] == null ? '' : String(one.own[k.key]))}</select>`}</td>` : ''}</tr>`).join('')}</tbody></table>
        <div style="margin-top:14px">${label('Different for one person', `<select id="tpOne" style="width:auto">${options([['', 'Choose a person'], ...staff.map((x) => [x.uid, `${x.name} (${ROLE[x.role]})`])], person)}</select>`)}</div>`;
      const b = body(); b.querySelector('#tpOne').addEventListener('change', (e) => { person = e.target.value; void show(); });
      b.querySelectorAll('[data-role]').forEach((c) => c.addEventListener('change', async () => { const ok = await act(c, async () => { await rpc('ta_permission_set', { p_key: c.dataset.key, p_granted: c.checked, p_role: c.dataset.role, p_employee: null }); toast('Saved'); return true; }); if (!ok) c.checked = !c.checked; }));
      b.querySelectorAll('[data-one]').forEach((c) => c.addEventListener('change', async () => { await act(c, async () => { await rpc('ta_permission_set', { p_key: c.dataset.key, p_granted: c.value === '' ? null : c.value === 'true', p_role: null, p_employee: person }); toast('Saved'); }); await show(); }));
    }

    // ------------------------------------------------------------ settings (owner)
    async function settings(body) {
      const s = me.settings, check = (n, t, hint) => label('', `<input type="checkbox" name="${n}" style="width:auto" ${s[n] ? 'checked' : ''}> ${esc(t)}`, hint), num = (n, t, min, max, hint) => label(t, `<input type="number" name="${n}" min="${min}" max="${max}" value="${esc(s[n])}" required style="width:120px">`, hint);
      body().innerHTML = `<form id="tpSet" style="max-width:640px"><h3>Pay periods</h3><div class="row" style="gap:12px;margin-top:8px">${label('Pay period', `<select name="pay_period_type">${options([['weekly', 'Every week'], ['biweekly', 'Every two weeks'], ['semimonthly', 'Twice a month'], ['monthly', 'Every month']], s.pay_period_type)}</select>`)}${label('First day of any pay period', `<input type="date" name="pay_period_anchor" value="${esc(s.pay_period_anchor)}" required>`)}</div>${check('show_estimated_pay', 'Employees can see their estimated pay')}
        <h3>Time clock</h3><div style="margin-top:8px">${check('require_pin_at_pos', 'Ask for the PIN when clocking in at a register')}${check('location_check', 'Check once, at clock-in in the app, whether the phone is near the store', 'Only a note for you. It never stops anyone from clocking in, and phones ask for permission first. Enter each store’s position below.')}${num('forgotten_after_hours', 'Flag entries still open after this many hours', 1, 72, 'They are never closed for anyone.')}${num('clock_skew_minutes', 'Flag offline events when the phone clock is off by more than this many minutes', 1, 120)}</div>
        ${me.locations.map((l) => `<div class="row" style="gap:12px" data-place="${esc(l.id)}">${label(`${l.name}: latitude`, `<input type="number" step="any" value="${esc(l.lat)}">`)}${label('Longitude', `<input type="number" step="any" value="${esc(l.lng)}">`)}</div>`).join('')}
        <h3>Notifications</h3><p class="muted" style="font-size:12px;margin:4px 0 8px">Starting point for new people. Everyone can change their own in the app.</p>${check('alert_low_default', 'Alert when an item runs low')}${check('alert_zero_default', 'Alert when an item runs out')}<div class="row" style="gap:12px">${label('Quiet from', `<input type="time" name="quiet_start" value="${esc(String(s.quiet_start || '').slice(0, 5))}">`)}${label('Quiet until', `<input type="time" name="quiet_end" value="${esc(String(s.quiet_end || '').slice(0, 5))}">`)}${label('Daily summary at', `<select name="digest_hour">${options(Array.from({ length: 24 }, (_, h) => [h, new Date(Date.UTC(2020, 0, 1, h)).toLocaleTimeString(undefined, { hour: 'numeric', timeZone: 'UTC' })]), s.digest_hour)}</select>`)}</div>
        <h3>Messages and documents</h3><div style="margin-top:8px">${check('dms_enabled', 'Allow direct messages between two people')}${check('doc_sharing', 'Employees can save or share their own tax documents from the app')}${num('retention_years', 'Keep records of people who left for this many years', 1, 50)}</div><button class="btn btn-accent">Save settings</button></form>`;
      body().querySelector('#tpSet').addEventListener('submit', (e) => {
        e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
        for (const k of ['show_estimated_pay', 'require_pin_at_pos', 'location_check', 'alert_low_default', 'alert_zero_default', 'dms_enabled', 'doc_sharing']) f[k] = !!f[k];
        for (const k of ['forgotten_after_hours', 'clock_skew_minutes', 'digest_hour', 'retention_years']) f[k] = Number(f[k]);
        if (!f.quiet_start || !f.quiet_end) { f.quiet_start = '00:00'; f.quiet_end = '00:00'; }
        void act(e.submitter, async () => {
          for (const r of e.target.querySelectorAll('[data-place]')) { const [a, b] = [...r.querySelectorAll('input')].map((i) => (i.value === '' ? null : Number(i.value))), l = me.locations.find((x) => x.id === r.dataset.place); if (a !== (l.lat ?? null) || b !== (l.lng ?? null)) await rpc('ta_place_save', { p_location: l.id, p_lat: a, p_lng: b }); }
          await rpc('ta_settings_save', { p_patch: f }); me = await rpc('ta_me', {}); toast('Settings saved');
        });
      });
    }

    el.innerHTML = '<div class="spin">Loading…</div>';
    rpc('ta_me', {}).then((m) => { if (!alive) return undefined; me = m; if (!tabs().some((t) => t[0] === tab)) tab = 'people'; return show(); }).catch((e) => { if (alive) el.innerHTML = `<div class="card">${esc(words(e))}</div>`; });
    return { unmount() { alive = false; } };
  }
  return { mount };
})();
