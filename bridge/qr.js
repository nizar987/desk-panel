// A QR code (ISO/IEC 18004) of a short text: byte mode, error correction M, versions 1 to 13 (331 bytes).
// Only what the pairing link needs. qr(text) -> { size, path }, the dark modules as an SVG path.
'use strict';

// Per version: [error correction bytes per block, [blocks, data bytes], [blocks, data bytes]]
const BLOCKS = [null, [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]],
  [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]], [30, [1, 50], [4, 51]], [22, [6, 36], [2, 37]], [22, [8, 37], [1, 38]]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62]];
const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => ((y >> 1) + Math.floor(x / 3)) % 2,
  (x, y) => (x * y) % 2 + (x * y) % 3, (x, y) => ((x * y) % 2 + (x * y) % 3) % 2, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2];

// GF(256) with the polynomial 0x11d, for the Reed-Solomon bytes
const EXP = [];
const LOG = [];
for (let i = 0, v = 1; i < 255; i++) { EXP[i] = v; LOG[v] = i; v = v << 1 ^ (v > 127 ? 0x11d : 0); }
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function errorBytes(data, n) {
  let gen = [1]; // (x - 1)(x - 2)(x - 4)…, highest power first
  for (let i = 0; i < n; i++) gen = [...gen, 0].map((c, j) => c ^ mul(gen[j - 1] || 0, EXP[i]));
  const rest = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const lead = rest[i];
    gen.forEach((c, j) => { rest[i + j] ^= mul(c, lead); });
  }
  return rest.slice(data.length);
}

const bitsOf = (value, n) => Array.from({ length: n }, (_, i) => (value >> (n - 1 - i)) & 1);

function codewords(bytes, version) {
  const [ec, ...groups] = BLOCKS[version];
  const sizes = groups.flatMap(([n, len]) => Array(n).fill(len));
  const capacity = sizes.reduce((a, b) => a + b, 0);
  const bits = [...bitsOf(4, 4), ...bitsOf(bytes.length, version < 10 ? 8 : 16), ...[...bytes].flatMap(b => bitsOf(b, 8))];
  bits.push(...Array(Math.min(4, capacity * 8 - bits.length)).fill(0));
  while (bits.length % 8) bits.push(0);
  const data = Array.from({ length: bits.length / 8 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));
  for (let i = 0; data.length < capacity; i++) data.push(i % 2 ? 0x11 : 0xec);
  let at = 0;
  const blocks = sizes.map(len => data.slice(at, at += len));
  const checks = blocks.map(b => errorBytes(b, ec));
  const weave = (list, n) => Array.from({ length: n }, (_, i) => list.map(b => b[i])).flat().filter(b => b !== undefined);
  return [...weave(blocks, Math.max(...sizes)), ...weave(checks, ec)];
}

// The remainder of value * 2^n by the polynomial, as the format and version bits need
const bch = (value, n, poly) => {
  let r = value << n;
  for (let i = 31 - Math.clz32(r); i >= n; i--) if (r >> i & 1) r ^= poly << (i - n);
  return value << n | r;
};

function draw(version, words, mask) {
  const size = 17 + 4 * version;
  const m = Array.from({ length: size }, () => Array(size).fill(null));
  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < size && y < size) m[y][x] = v ? 1 : 0; };
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  }
  for (const cy of ALIGN[version]) for (const cx of ALIGN[version]) {
    if (m[cy][cx] !== null) continue; // under a finder pattern
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  }
  for (let i = 8; i < size - 8; i++) { if (m[6][i] === null) set(i, 6, i % 2 === 0); if (m[i][6] === null) set(6, i, i % 2 === 0); }
  const format = bch(mask, 10, 0x537) ^ 0x5412; // level M is 00
  for (let i = 0; i < 15; i++) {
    const bit = format >> i & 1;
    set(8, i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, bit);
    set(i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i, 8, bit);
  }
  set(8, size - 8, 1);
  if (version >= 7) {
    const v = bch(version, 12, 0x1f25);
    for (let i = 0; i < 18; i++) { const a = size - 11 + i % 3, b = Math.floor(i / 3); set(a, b, v >> i & 1); set(b, a, v >> i & 1); }
  }
  const bits = words.flatMap(w => bitsOf(w, 8));
  let n = 0;
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5; // the timing column
    for (let i = 0; i < size; i++) {
      const y = up ? size - 1 - i : i;
      for (const x of [right, right - 1]) if (m[y][x] === null) m[y][x] = (bits[n++] || 0) ^ (MASKS[mask](x, y) === 0 ? 1 : 0);
    }
  }
  return m;
}

// How hard a mask is to read; the mask with the lowest score is used
function penalty(m) {
  const size = m.length;
  let score = 0;
  for (const rows of [m, m[0].map((_, x) => m.map(r => r[x]))]) for (const row of rows) {
    const line = row.join('');
    for (const run of line.match(/0{5,}|1{5,}/g) || []) score += run.length - 2;
    for (let i = 0; i + 11 <= size; i++) if (['10111010000', '00001011101'].includes(line.slice(i, i + 11))) score += 40;
  }
  for (let y = 1; y < size; y++) for (let x = 1; x < size; x++) if (m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) score += 3;
  const dark = m.flat().reduce((a, b) => a + b, 0) / (size * size);
  return score + Math.floor(Math.abs(dark - 0.5) * 20) * 10;
}

function qr(text) {
  const bytes = Buffer.from(text, 'utf8');
  const version = BLOCKS.findIndex((b, v) => b && b.slice(1).reduce((a, [n, len]) => a + n * len, 0) >= bytes.length + (v < 10 ? 2 : 3));
  if (version < 0) throw new Error('text too long for a QR code');
  const words = codewords(bytes, version);
  const best = MASKS.map((_, i) => draw(version, words, i)).map(m => ({ m, p: penalty(m) })).reduce((a, b) => (b.p < a.p ? b : a)).m;
  return { size: best.length, path: best.flatMap((row, y) => row.map((v, x) => (v ? `M${x} ${y}h1v1h-1z` : ''))).join('') };
}

module.exports = { qr };
