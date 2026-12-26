// QR code for a count sheet link. One size only: version 5, error correction M, byte mode, up to 84 characters.
// Version 5-M holds 86 data bytes in two blocks, each followed by 24 error correction bytes.
export const QR_SIZE = 37;
export const QR_MAX = 84;
const DATA = 86, BLOCKS = 2, EC = 24;

function gmul(a: number, b: number): number {
  let r = 0;
  for (let i = 7; i >= 0; i--) { r = (r << 1) ^ ((r >>> 7) * 0x11d); r ^= ((b >>> i) & 1) * a; }
  return r & 0xff;
}
function divisor(degree: number): number[] {
  const out: number[] = Array.from({ length: degree }, (_, i) => (i === degree - 1 ? 1 : 0));
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) { out[j] = gmul(out[j], root); if (j + 1 < degree) out[j] ^= out[j + 1]; }
    root = gmul(root, 2);
  }
  return out;
}
function remainder(data: number[], div: number[]): number[] {
  const out = div.map(() => 0);
  for (const b of data) { const f = b ^ (out.shift() as number); out.push(0); div.forEach((c, i) => { out[i] ^= gmul(c, f); }); }
  return out;
}
const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0, (_x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Dark squares, rows top to bottom. */
export function qrMatrix(text: string): boolean[][] {
  const bytes = Array.from(text, (c) => c.charCodeAt(0));
  if (bytes.length > QR_MAX || bytes.some((b) => b > 127)) throw new Error('QR text must be plain and at most 84 characters');
  const bits: number[] = [];
  const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  put(4, 4); put(bytes.length, 8); bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, DATA * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < DATA; pad ^= 0xec ^ 0x11) data.push(pad);
  const size = DATA / BLOCKS, div = divisor(EC), blocks = Array.from({ length: BLOCKS }, (_, i) => data.slice(i * size, (i + 1) * size)), ecs = blocks.map((b) => remainder(b, div)), all: number[] = [];
  for (let i = 0; i < size; i++) for (const b of blocks) all.push(b[i]);
  for (let i = 0; i < EC; i++) for (const e of ecs) all.push(e[i]);

  const m = Array.from({ length: QR_SIZE }, () => Array<boolean>(QR_SIZE).fill(false)), fixed = m.map((r) => r.map(() => false));
  const set = (x: number, y: number, v: boolean) => { if (x >= 0 && y >= 0 && x < QR_SIZE && y < QR_SIZE) { m[y][x] = v; fixed[y][x] = true; } };
  for (let i = 0; i < QR_SIZE; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [QR_SIZE - 4, 3], [3, QR_SIZE - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(30 + dx, 30 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  const format = (mask: number) => {
    let rem = mask;                                                  // level M is 00
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const f = ((mask << 10) | rem) ^ 0x5412, bit = (i: number) => ((f >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(QR_SIZE - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, QR_SIZE - 15 + i, bit(i));
    set(8, QR_SIZE - 8, true);
  };
  format(0);
  let i = 0;
  for (let right = QR_SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < QR_SIZE; v++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? QR_SIZE - 1 - v : v;
      if (!fixed[y][x] && i < all.length * 8) { m[y][x] = ((all[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
    }
  }
  const flip = (mask: number) => { for (let y = 0; y < QR_SIZE; y++) for (let x = 0; x < QR_SIZE; x++) if (!fixed[y][x] && MASKS[mask](x, y)) m[y][x] = !m[y][x]; };
  let best = 0, low = Infinity;
  for (let k = 0; k < 8; k++) { flip(k); format(k); const p = penalty(m); if (p < low) { low = p; best = k; } flip(k); }
  flip(best); format(best);
  return m;
}
function penalty(m: boolean[][]): number {
  let p = 0, dark = 0;
  for (const g of [m, m[0].map((_, x) => m.map((r) => r[x]))]) for (const row of g) {
    let run = 1;
    for (let x = 1; x <= row.length; x++) { if (row[x] === row[x - 1]) run++; else { if (run >= 5) p += run - 2; run = 1; } }
    const s = row.map(Number).join('');
    for (let x = 0; x + 11 <= s.length; x++) { const w = s.slice(x, x + 11); if (w === '10111010000' || w === '00001011101') p += 40; }
  }
  for (let y = 0; y < m.length; y++) for (let x = 0; x < m.length; x++) { if (m[y][x]) dark++; if (y && x && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) p += 3; }
  return p + Math.floor(Math.abs((dark * 100) / (m.length * m.length) - 50) / 5) * 10;
}
