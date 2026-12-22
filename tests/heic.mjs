// Made-up HEIC photo for the tests: left half red, right half blue. No encoder is installed, so the file is written by hand:
// HEVC with uncompressed blocks (PCM), one slice per 16x16 block, which keeps the arithmetic coding down to fixed bytes.

/** Bit writer with the Exp-Golomb codes of HEVC. */
function bits() {
  let s = '';
  const w = {
    u(n, v) { s += v.toString(2).padStart(n, '0'); return w; },
    ue(...vs) { for (const v of vs) { const b = (v + 1).toString(2); s += '0'.repeat(b.length - 1) + b; } return w; },
    /** Stop bit and zeros up to the byte. */
    end() { s += '1'; s = s.padEnd(Math.ceil(s.length / 8) * 8, '0'); return Buffer.from(s.match(/.{8}/g).map((b) => parseInt(b, 2))); }
  };
  return w;
}

/** NAL unit: header, content, and a 3 after each pair of zeros that could be taken for a start code. */
function nal(type, content) {
  const out = [type << 1, 1];
  let zeros = 0;
  for (const b of content) {
    if (zeros >= 2 && b <= 3) { out.push(3); zeros = 0; }
    out.push(b);
    zeros = b ? 0 : zeros + 1;
  }
  return Buffer.from(out);
}

const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x, i * 2)); return b; };
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x, i * 4)); return b; };
const box = (type, ...parts) => { const c = Buffer.concat(parts.map((p) => Buffer.from(p))); return Buffer.concat([u32(c.length + 8), Buffer.from(type), c]); };
const full = (type, version, flags, ...parts) => box(type, u32(version * 2 ** 24 + flags), ...parts);

/**
 * `width` and `height`: multiples of 16. `turned`: the photo says to show it a quarter turn anticlockwise.
 * `declared`: size written in the file instead of the real one. `gray(x, y)`: a grey picture (0-255) instead of the two colours.
 */
export function fakeHeic({ width = 160, height = 96, turned = false, gray, declared = [width, height] } = {}) {
  const profile = (w) => w.u(8, 1).u(32, 0x60000000).u(4, 0b1001).u(32, 0).u(12, 0).u(8, 153);
  const vps = profile(bits().u(4, 0).u(2, 3).u(6, 0).u(3, 0).u(1, 1).u(16, 0xffff)).u(1, 1).ue(0, 0, 0).u(6, 0).ue(0).u(2, 0).end();
  const sps = profile(bits().u(4, 0).u(3, 0).u(1, 1)).ue(0, 1, width, height).u(1, 0).ue(0, 0, 0).u(1, 1).ue(0, 0, 0)
    .ue(1, 0, 0, 2, 0, 0) // blocks of 16, transforms from 4 to 16
    .u(3, 0).u(1, 1).u(4, 7).u(4, 7).ue(1, 0).u(1, 1) // PCM on, 8 bits, blocks of 16
    .ue(0).u(5, 0).end();
  const pps = bits().ue(0, 0).u(7, 0).ue(0, 0, 0).u(3, 0).ue(0, 0).u(7, 0).u(3, 0b101).u(2, 0).ue(0).u(2, 0).end();

  const cols = width / 16;
  const count = cols * (height / 16);
  const slices = Array.from({ length: count }, (_, i) => {
    const head = bits().u(1, i ? 0 : 1).u(1, 0).ue(0);
    if (i) head.u(Math.ceil(Math.log2(count)), i);
    const [y, cb, cr] = i % cols < cols / 2 ? [76, 85, 255] : [29, 255, 107]; // red, blue
    const [left, top] = [(i % cols) * 16, Math.floor(i / cols) * 16];
    const block = gray
      ? Buffer.concat([Buffer.from(Array.from({ length: 256 }, (_v, n) => gray(left + (n % 16), top + (n >> 4)))), Buffer.alloc(128, 128)])
      : Buffer.concat([Buffer.alloc(256, y), Buffer.alloc(64, cb), Buffer.alloc(64, cr)]);
    const data = nal(19, Buffer.concat([head.ue(2, 0).end(), Buffer.from([0x86, 0x80]), block, Buffer.from([0xfe, 0x80])]));
    return Buffer.concat([u32(data.length), data]);
  });
  const image = Buffer.concat(slices);

  const sets = [[32, vps], [33, sps], [34, pps]].map(([type, content]) => { const n = nal(type, content); return Buffer.concat([Buffer.from([0x80 | type]), u16(1, n.length), n]); });
  const hvcC = box('hvcC', [1, 1], u32(0x60000000), [0x90, 0, 0, 0, 0, 0, 153, 0xf0, 0, 0xfc, 0xfd, 0xf8, 0xf8, 0, 0, 0x0f, 3], ...sets);
  const ftyp = box('ftyp', 'heic', u32(0), 'mif1heic');
  const meta = (offset) => full('meta', 0, 0,
    full('hdlr', 0, 0, u32(0), 'pict', u32(0, 0, 0), [0]),
    full('pitm', 0, 0, u16(1)),
    full('iloc', 0, 0, [0x44, 0], u16(1, 1, 0, 1), u32(offset, image.length)),
    full('iinf', 0, 0, u16(1), full('infe', 2, 0, u16(1, 0), 'hvc1', [0])),
    box('iprp',
      box('ipco', hvcC, full('ispe', 0, 0, u32(...declared)), ...(turned ? [box('irot', [1])] : [])),
      full('ipma', 0, 0, u32(1), u16(1), turned ? [3, 0x81, 2, 0x83] : [2, 0x81, 2])));
  return Buffer.concat([ftyp, meta(ftyp.length + meta(0).length + 8), box('mdat', image)]);
}
