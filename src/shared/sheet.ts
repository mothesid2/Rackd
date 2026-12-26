// The printed count sheet. One layout, drawn once as text, lines and boxes, then written as a PDF (phones, Save as PDF) or
// as SVG pages (the register's print dialog). SheetItem has no quantity, cost or price, so none can reach the paper.
import { qrMatrix } from './qr';
import { byVendor, COUNT_LINK, shortId, type CountItem, type CountSession, type Shrink } from './counts';
import { packLabel } from './packs';

export interface SheetItem { name: string; pack?: string | null }
export interface SheetInput {
  category: string; vendors: { name: string | null; items: SheetItem[] }[];
  count_id: string; generated_at: string; generated_by: string; link: string;
}
export type Mark = { t: 'text'; x: number; y: number; size: number; bold: boolean; text: string } | { t: 'line'; x1: number; y1: number; x2: number; y2: number; w: number } | { t: 'fill'; x: number; y: number; w: number; h: number; gray: number };
/** Points, letter portrait, y measured down from the top. */
export const PAGE = { w: 612, h: 792, margin: 25 };
const ROW = 20, COL = 74, BODY = 9, BLANKS = 3, BOTTOM = PAGE.h - PAGE.margin - 56;      // the footer with the QR code sits below BOTTOM

// Helvetica widths, 1/1000 of the size, for characters 32 to 126
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const width = (s: string, size: number, bold = false) => { let n = 0; for (const c of s) n += W[c.charCodeAt(0) - 32] ?? 600; return (n * size * (bold ? 1.07 : 1)) / 1000; };
/** The built-in PDF fonts cover Western European letters. Anything else is written without its accent, or as "?". */
export function printable(s: string): string {
  return [...String(s ?? '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\s+/g, ' ').trim()]
    .map((c) => { if (c.charCodeAt(0) < 256 && c.length === 1) return c; const plain = c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); return /^[\x20-\xff]+$/.test(plain) ? plain : '?'; }).join('');
}
function wrap(text: string, max: number, size: number): string[] {
  const out: string[] = []; let line = '';
  for (let word of printable(text).split(' ')) {
    while (width(word, size) > max) { let n = word.length; while (n > 1 && width(word.slice(0, n), size) > max) n--; if (line) { out.push(line); line = ''; } out.push(word.slice(0, n)); word = word.slice(n); }
    if (!line) line = word; else if (width(`${line} ${word}`, size) <= max) line += ` ${word}`; else { out.push(line); line = word; }
  }
  if (line || !out.length) out.push(line);
  return out;
}

export function layoutSheet(input: SheetInput): Mark[][] {
  const pages: Mark[][] = []; let page: Mark[] = [], y = 0;
  const L = PAGE.margin, R = PAGE.w - PAGE.margin, C1 = R - 2 * COL, C2 = R - COL;
  const text = (x: number, base: number, s: string, size = BODY, bold = false, to: Mark[] = page) => { to.push({ t: 'text', x, y: base, size, bold, text: s }); };
  const line = (x1: number, y1: number, x2: number, y2: number, w = 0.5) => { page.push({ t: 'line', x1, y1, x2, y2, w }); };
  const fill = (x: number, top: number, w: number, h: number, gray: number) => { page.push({ t: 'fill', x, y: top, w, h, gray }); };
  const center = (x1: number, x2: number, base: number, s: string, size = BODY, bold = false) => text((x1 + x2 - width(s, size, bold)) / 2, base, s, size, bold);
  const next = () => { page = []; pages.push(page); y = L + 30; };
  /** One table row: outline, the two boxes, and the text in the first column. */
  const row = (lines: string[], o: { h?: number; gray?: number; bold?: boolean; boxes?: [string, string] } = {}) => {
    const h = o.h ?? Math.max(ROW, lines.length * 11 + 8);
    if (o.gray) fill(L, y, R - L, h, o.gray);
    lines.forEach((s, i) => text(L + 5, y + (h - (lines.length - 1) * 11) / 2 + i * 11 + 3.2, s, BODY, o.bold));
    if (o.boxes) { center(C1, C2, y + h / 2 + 3.2, o.boxes[0], BODY, true); center(C2, R, y + h / 2 + 3.2, o.boxes[1], BODY, true); }
    line(L, y + h, R, y + h); for (const x of [L, C1, C2, R]) line(x, y, x, y + h);
    y += h;
  };
  const head = (vendor: string) => { const title = wrap(`VENDOR: ${vendor}`, C1 - L - 14, 10); line(L, y, R, y); row(title, { gray: 0.9, bold: true, boxes: ['Count', 'Recount'] }); };

  next();
  for (const v of input.vendors) {
    const name = v.name?.trim() || 'Unassigned', short = wrap(name, C1 - L - 120, BODY)[0];
    if (y + 3 * ROW > BOTTOM) next();
    head(name);
    const room = (h: number) => { if (y + h > BOTTOM) { next(); head(name); } };
    for (const i of v.items) { const lines = wrap(i.pack ? `${i.name} (${i.pack})` : i.name, C1 - L - 10, BODY); room(Math.max(ROW, lines.length * 11 + 8)); row(lines); }
    for (let n = 0; n < BLANKS; n++) { room(ROW); row(['']); }
    room(ROW); row([`Total, ${short}`], { gray: 0.95, bold: true });
    y += 14;
  }
  if (y + ROW > BOTTOM) next();
  line(L, y, R, y); row(wrap(`CATEGORY TOTAL: ${input.category}`, C1 - L - 10, BODY).slice(0, 2), { h: ROW + 4, gray: 0.9, bold: true });
  y += 16;
  const cols = [L, L + 150, L + 290, L + 430, R];
  if (y + 18 + 3 * 28 > BOTTOM) next();
  fill(L, y, R - L, 18, 0.9); line(L, y, R, y);
  ['Sign-off', 'Initials', 'Date', 'Time'].forEach((s, i) => text(cols[i] + 5, y + 12.4, s, BODY, true));
  for (const x of cols) line(x, y, x, y + 18 + 3 * 28);
  y += 18; line(L, y, R, y);
  for (const who of ['Counted by', 'Recounted by', 'Manager sign-off']) { text(L + 5, y + 17.2, who); y += 28; line(L, y, R, y); }

  const qr = qrMatrix(input.link), cell = 46 / qr.length, title = wrap(input.category, R - L - 110, 13)[0];
  pages.forEach((p, n) => {
    const of = `Page ${n + 1} of ${pages.length}`;
    text(L, L + 14, title, 13, true, p); text(R - width(of, BODY), L + 14, of, BODY, false, p);
    p.push({ t: 'line', x1: L, y1: L + 21, x2: R, y2: L + 21, w: 0.75 });
    const top = PAGE.h - PAGE.margin - 46;
    text(L, top + 34, printable(`Count ${input.count_id}, generated ${input.generated_at} by ${input.generated_by}`), 7, false, p);
    text(L, top + 43, 'Scan the code with the Rackd Staff app or at the register to enter this count.', 7, false, p);
    qr.forEach((r, yy) => { for (let x = 0; x < r.length; x++) { if (!r[x]) continue; let e = x; while (r[e + 1]) e++; p.push({ t: 'fill', x: R - 46 + x * cell, y: top + yy * cell, w: (e - x + 1) * cell, h: cell, gray: 0 }); x = e; } });
  });
  return pages;
}

/** The sheet of a generated count, in the order its lines are entered later. Lines written in by hand are not printed again. */
export function sheetOf(c: CountSession & { items: CountItem[] }, tz: string): Mark[][] {
  const items = c.items.filter((i) => !i.write_in).sort((a, b) => a.sort_index - b.sort_index).map((i) => ({ name: i.name, vendor: i.vendor, pack: i.pack_name && i.pack_units ? packLabel({ name: i.pack_name, units_per_pack: i.pack_units }) : null }));
  return layoutSheet({ category: c.category, vendors: byVendor(items), count_id: shortId(c.uid), generated_by: c.generated_by_name || 'Rackd', link: COUNT_LINK + c.uid, generated_at: new Intl.DateTimeFormat('en-US', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(c.generated_at)) });
}

/** The shrink report as black and white pages: the first column takes the room, the others are numbers on the right. */
export function layoutShrink(s: Shrink, title: string, period: string, made: string): Mark[][] {
  const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, pct = (n: number | null) => (n == null ? '-' : `${n}%`), L = PAGE.margin + 11, R = PAGE.w - PAGE.margin - 11, cols = [R - 200, R - 100, R], pages: Mark[][] = [];
  let page: Mark[] = [], y = 0;
  const text = (x: number, base: number, t: string, size = BODY, bold = false) => { page.push({ t: 'text', x, y: base, size, bold, text: t }); };
  const next = () => { page = []; pages.push(page); text(L, L + 12, printable(title), 13, true); text(L, L + 26, printable(period)); y = L + 40; };
  const row = (cells: string[], bold = false) => {
    if (y + 16 > PAGE.h - PAGE.margin - 24) next();
    if (bold) page.push({ t: 'fill', x: L, y, w: R - L, h: 16, gray: 0.9 });
    text(L + 4, y + 11, wrap(cells[0], cols[0] - L - 70, BODY)[0], BODY, bold); cells.slice(1).forEach((c, i) => text(cols[i] - 4 - width(c, BODY, bold), y + 11, c, BODY, bold));
    page.push({ t: 'line', x1: L, y1: y + 16, x2: R, y2: y + 16, w: 0.4 }); y += 16;
  };
  next();
  row(['Total', 'Units', 'At cost', '% of sales'], true); row(['Net shrink', String(s.units), usd(s.cost), pct(s.percent)]); row(['Shortages', String(s.short_units), usd(s.short_cost), '']); row(['Overages', String(s.over_units), usd(s.over_cost), '']); row(['Sales', '', usd(s.sales), '']);
  for (const [name, list] of [['Category', s.category], ['Vendor', s.vendor], ['Reason', s.reason], ['Day of week', s.weekday], ['Time of day', s.shift], ['Top items', s.items]] as const) {
    if (!list.length) continue;
    y += 12; if (y + 48 > PAGE.h - PAGE.margin - 24) next();
    row([name, 'Units', 'At cost', '% of sales'], true); for (const g of list) row([g.key, String(g.units), usd(g.cost), pct(g.percent)]);
  }
  pages.forEach((p, i) => { const of = `Page ${i + 1} of ${pages.length}`; p.push({ t: 'text', x: R - width(of, 8), y: PAGE.h - PAGE.margin, size: 8, bold: false, text: of }, { t: 'text', x: L, y: PAGE.h - PAGE.margin, size: 8, bold: false, text: printable(made) }); });
  return pages;
}

const n2 = (n: number) => String(Math.round(n * 100) / 100);
export function sheetPdf(pages: Mark[][]): Uint8Array {
  const str = (s: string) => `(${s.replace(/[\\()]/g, '\\$&')})`;
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}]>>`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>'];
  for (const [i, marks] of pages.entries()) {
    const c = marks.map((m) => m.t === 'text' ? (m.text ? `BT /${m.bold ? 'B' : 'F'} ${m.size} Tf ${n2(m.x)} ${n2(PAGE.h - m.y)} Td ${str(m.text)} Tj ET` : '')
      : m.t === 'line' ? `${m.w} w ${n2(m.x1)} ${n2(PAGE.h - m.y1)} m ${n2(m.x2)} ${n2(PAGE.h - m.y2)} l S` : `${m.gray} g ${n2(m.x)} ${n2(PAGE.h - m.y - m.h)} ${n2(m.w)} ${n2(m.h)} re f 0 g`).filter(Boolean).join('\n');
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PAGE.w} ${PAGE.h}]/Resources<</Font<</F 3 0 R/B 4 0 R>>>>/Contents ${6 + i * 2} 0 R>>`, `<</Length ${c.length}>>\nstream\n${c}\nendstream`);
  }
  let out = '%PDF-1.4\n'; const at: number[] = [];
  objects.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Uint8Array.from(out, (ch) => ch.charCodeAt(0));
}
/** A page for a browser window to print: one SVG per sheet of paper. */
export function sheetHtml(pages: Mark[][], title: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
  const gray = (g: number) => { const v = Math.round(g * 255); return `rgb(${v},${v},${v})`; };
  const svg = pages.map((marks) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE.w} ${PAGE.h}">${marks.map((m) => m.t === 'text' ? `<text x="${n2(m.x)}" y="${n2(m.y)}" font-size="${m.size}"${m.bold ? ' font-weight="700"' : ''}${m.text ? ` textLength="${n2(width(m.text, m.size, m.bold))}" lengthAdjust="spacingAndGlyphs"` : ''}>${esc(m.text)}</text>`
    : m.t === 'line' ? `<path d="M${n2(m.x1)} ${n2(m.y1)}L${n2(m.x2)} ${n2(m.y2)}" stroke="#000" stroke-width="${m.w}"/>` : `<rect x="${n2(m.x)}" y="${n2(m.y)}" width="${n2(m.w)}" height="${n2(m.h)}" fill="${gray(m.gray)}" shape-rendering="${m.gray ? 'auto' : 'crispEdges'}"/>`).join('')}</svg>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:letter portrait;margin:0}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}body{margin:0;font-family:Helvetica,Arial,sans-serif}svg{display:block;width:8.5in;height:11in;break-after:page}svg:last-child{break-after:auto}</style></head><body>${svg}</body></html>`;
}
