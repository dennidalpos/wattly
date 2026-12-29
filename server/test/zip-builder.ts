// Archivi zip fatti a mano per le prove, anche sbagliati apposta: ogni campo si può falsare.
import zlib from 'node:zlib';

export interface Item {
  name: string;
  data?: string | Buffer;
  stored?: boolean;
  /** Misure e controllo dietro ai dati invece che davanti */
  late?: boolean;
  /** Tutto il resto: valori falsi al posto di quelli giusti */
  rawName?: Buffer; localName?: string; packed?: Buffer; bytes?: number; crc?: number; localCrc?: number; tailCrc?: number; flags?: number; method?: number; system?: number; attributes?: number; extra?: Buffer; at?: number;
}

const u16 = (...v: number[]) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16LE(x, i * 2)); return b; };
const u32 = (...v: number[]) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, i * 4)); return b; };

export function zipOf(items: Item[], more: { before?: Buffer; gap?: Buffer; after?: Buffer; comment?: string; disk?: number; count?: number } = {}): Buffer {
  const parts: Buffer[] = [more.before ?? Buffer.alloc(0)];
  let at = parts[0].length;
  const index: Buffer[] = [];
  for (const i of items) {
    const data = Buffer.from(i.data ?? '');
    const packed = i.packed ?? (i.stored ? data : zlib.deflateRawSync(data));
    const [bytes, crc, method] = [i.bytes ?? data.length, i.crc ?? zlib.crc32(data), i.method ?? (i.stored ? 0 : 8)];
    const flags = i.flags ?? (0x800 | (i.late ? 8 : 0));
    const name = i.rawName ?? Buffer.from(i.name);
    const local = i.localName === undefined ? name : Buffer.from(i.localName);
    const head = Buffer.concat([u32(0x04034b50), u16(20, flags, method, 0, 0), i.late ? u32(0, 0, 0) : u32(i.localCrc ?? crc, packed.length, bytes), u16(local.length, 0), local]);
    const tail = i.late ? u32(0x08074b50, i.tailCrc ?? crc, packed.length, bytes) : Buffer.alloc(0);
    index.push(Buffer.concat([u32(0x02014b50), Buffer.from([45, i.system ?? 3]), u16(20, flags, method, 0, 0), u32(crc, packed.length, bytes), u16(name.length, i.extra?.length ?? 0, 0, 0, 0), u32(i.attributes ?? 0x81a40000, i.at ?? at), name, i.extra ?? Buffer.alloc(0)]));
    parts.push(head, packed, tail);
    at += head.length + packed.length + tail.length;
  }
  parts.push(more.gap ?? Buffer.alloc(0));
  at += more.gap?.length ?? 0;
  const table = Buffer.concat(index);
  const comment = Buffer.from(more.comment ?? '');
  const count = more.count ?? items.length;
  return Buffer.concat([...parts, table, u32(0x06054b50), u16(more.disk ?? 0, 0, count, count), u32(table.length, at), u16(comment.length), comment, more.after ?? Buffer.alloc(0)]);
}
