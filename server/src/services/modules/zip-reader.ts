/**
 * Lettore zip per i file dei moduli, con il solo node:zlib. Il file arriva da fuori e non è fidato: si accetta soltanto la forma che scrive
 * Wattly (module-file.ts) e nel dubbio si rifiuta. Le voci stanno una dopo l'altra, senza spazi in mezzo né niente prima o dopo, quindi non si
 * sovrappongono e due programmi non possono leggerci cose diverse. Le misure dell'indice sono un limite: si conta mentre si decomprime, e ci si ferma lì.
 */
import fs from 'node:fs';
import { pipeline, Readable } from 'node:stream';
import zlib from 'node:zlib';
import { HttpError } from '../../middleware/auth.js';
import { BAD_NAME, MAX_BYTES, MAX_ENTRIES } from './module-file.js';

/** `why` non si mostra: serve alle prove e a chi legge il registro del server. */
export function damaged(why: string): HttpError {
  return new HttpError(400, 'Questo file è rovinato o non è stato scritto da Wattly: fattelo mandare di nuovo', { code: why });
}

const END_BYTES = 22;
/** Voce dell'indice più lunga: misure fisse e nome. */
const NAME_BYTES = 1000;
const INDEX_BYTES = 32 * 1024 ** 2;
/** Un JSON ripetitivo può comprimersi anche 100 volte; sotto i 16 MB non importa, conta il totale. */
const MAX_RATIO = 300;
const RATIO_FROM = 16 * 1024 ** 2;
const PIECE = 256 * 1024;

export interface ZipEntry { name: string; bytes: number; packed: number; crc: number; flags: number; stored: boolean; at: number }

/** Nome che si può scrivere dentro una cartella, uguale su ogni PC. */
function checkName(name: string): void {
  const parts = name.split('/');
  if (name.length > 400 || parts.some((p) => !p || p === '.' || p === '..' || p.length > 200 || BAD_NAME.test(p))) throw damaged('nome');
}

/** Due nomi che su Windows sono lo stesso file, o un file che è anche la cartella di un altro. */
function checkTwins(names: string[]): void {
  const key = (n: string) => n.normalize('NFC').toUpperCase().toLowerCase();
  const seen = new Set(names.map(key));
  if (seen.size !== names.length) throw damaged('nome doppio');
  for (const n of names) {
    const parts = key(n).split('/');
    for (let i = 1; i < parts.length; i++) if (seen.has(parts.slice(0, i).join('/'))) throw damaged('nome doppio');
  }
}

export class ZipReader {
  private constructor(private readonly file: fs.promises.FileHandle, readonly entries: ReadonlyMap<string, ZipEntry>, readonly last: string) {}

  /** Legge e controlla l'indice; le voci si leggono poi una per volta. */
  static async open(path: string): Promise<ZipReader> {
    const file = await fs.promises.open(path, 'r');
    try {
      const list = await readIndex(file, (await file.stat()).size);
      return new ZipReader(file, new Map(list.map((e) => [e.name, e])), list.at(-1)!.name);
    } catch (e) {
      await file.close();
      throw e;
    }
  }

  close(): Promise<void> { return this.file.close(); }

  /** Il contenuto un pezzo per volta. Fidarsi solo se arriva in fondo: misura e controllo si sanno lì. */
  async *content(e: ZipEntry): AsyncGenerator<Buffer> {
    const start = await dataStart(this.file, e);
    const raw = Readable.from(range(this.file, start, e.packed), { objectMode: false });
    const inflate = e.stored ? null : zlib.createInflateRaw();
    const source = inflate ? pipeline(raw, inflate, () => {}) : raw;
    let bytes = 0;
    let crc = 0;
    try {
      for await (const piece of source as AsyncIterable<Buffer>) {
        bytes += piece.length;
        if (bytes > e.bytes) throw damaged('misura falsa');
        crc = zlib.crc32(piece, crc);
        yield piece;
      }
    } catch (err) {
      // Errori di zlib: dati che non si decomprimono
      throw /^Z_|^ERR_STREAM_PREMATURE_CLOSE$/.test((err as NodeJS.ErrnoException).code ?? '') ? damaged('compressione') : err;
    } finally { source.destroy(); raw.destroy(); }
    // Byte avanzati dopo la fine dei dati compressi: nessuno li ha guardati
    if (bytes !== e.bytes || (inflate && inflate.bytesWritten !== e.packed)) throw damaged('misura falsa');
    if (crc !== e.crc) throw damaged('controllo');
  }

  /** Una voce piccola, tutta in memoria. */
  async buffer(e: ZipEntry, max: number): Promise<Buffer> {
    if (e.bytes > max) throw new HttpError(413, 'File o dati troppo grandi');
    const pieces: Buffer[] = [];
    for await (const p of this.content(e)) pieces.push(p);
    return Buffer.concat(pieces);
  }
}

async function readAt(file: fs.promises.FileHandle, at: number, bytes: number): Promise<Buffer> {
  const b = Buffer.alloc(bytes);
  for (let n = 0; n < bytes;) {
    const { bytesRead } = await file.read(b, n, bytes - n, at + n);
    if (!bytesRead) throw damaged('troncato');
    n += bytesRead;
  }
  return b;
}
async function* range(file: fs.promises.FileHandle, at: number, bytes: number): AsyncGenerator<Buffer> {
  for (let n = 0; n < bytes; n += PIECE) yield await readAt(file, at + n, Math.min(PIECE, bytes - n));
}

/** Davanti ai dati: 30 byte e il nome. Dietro, se le misure non si sapevano ancora (bit 3), 16 byte che le ripetono. */
const HEAD = 30;
const TAIL = 16;
const nameBytes = (e: ZipEntry) => Buffer.byteLength(e.name);
const lengthOf = (e: ZipEntry) => HEAD + nameBytes(e) + e.packed + (e.flags & 8 ? TAIL : 0);

async function readIndex(file: fs.promises.FileHandle, size: number): Promise<ZipEntry[]> {
  if (size < END_BYTES || size > MAX_BYTES + INDEX_BYTES * 2) throw damaged('misura');
  const end = await readAt(file, size - END_BYTES, END_BYTES);
  // Niente commento in fondo, file divisi o zip64: l'indice finisce proprio dove comincia questo blocco
  const [count, indexBytes, indexAt] = [end.readUInt16LE(10), end.readUInt32LE(12), end.readUInt32LE(16)];
  if (end.readUInt32LE(0) !== 0x06054b50 || end.readUInt32LE(4) !== 0 || end.readUInt16LE(8) !== count || end.readUInt16LE(20) !== 0) throw damaged('fine');
  if (!count || count > MAX_ENTRIES + 1 || indexBytes > INDEX_BYTES || indexAt + indexBytes !== size - END_BYTES) throw damaged('indice');
  const b = await readAt(file, indexAt, indexBytes);
  const entries: ZipEntry[] = [];
  let at = 0;
  let next = 0;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) throw damaged('indice');
    const [system, flags, method, attributes] = [b[at + 5], b.readUInt16LE(at + 8), b.readUInt16LE(at + 10), b.readUInt32LE(at + 38)];
    const length = b.readUInt16LE(at + 28);
    // Campi aggiunti e commenti possono dire un altro nome o altre misure (zip64): Wattly non ne scrive
    if (!length || length > NAME_BYTES || b.readUInt32LE(at + 30) !== 0 || b.readUInt16LE(at + 34) !== 0 || at + 46 + length > b.length) throw damaged('indice');
    // Solo misure in fondo (bit 3) e nome in UTF-8 (bit 11): niente cifratura dello zip
    if (flags & ~0x0808 || (method !== 0 && method !== 8)) throw damaged('metodo');
    // Un file normale: né cartella, né collegamento, né dispositivo
    const type = attributes >>> 28;
    if (attributes & 0x458 || (system === 3 ? type !== 8 : type !== 0)) throw damaged('tipo');
    const raw = b.subarray(at + 46, at + 46 + length);
    let name: string;
    try { name = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw); } catch { throw damaged('nome'); }
    if (!(flags & 0x800) && raw.some((c) => c > 0x7f)) throw damaged('nome');
    checkName(name);
    const e = { name, bytes: b.readUInt32LE(at + 24), packed: b.readUInt32LE(at + 20), crc: b.readUInt32LE(at + 16), flags, stored: method === 0, at: b.readUInt32LE(at + 42) };
    if (e.at !== next || (e.stored && e.bytes !== e.packed)) throw damaged('indice');
    if (e.bytes > RATIO_FROM && e.bytes / MAX_RATIO > e.packed) throw damaged('gonfiato');
    next += lengthOf(e);
    total += e.bytes;
    if (next > indexAt || total > MAX_BYTES + INDEX_BYTES) throw damaged('misura');
    entries.push(e);
    at += 46 + length;
  }
  if (at !== b.length || next !== indexAt) throw damaged('indice');
  checkTwins(entries.map((e) => e.name));
  return entries;
}

/** Le misure ripetute davanti e dietro ai dati devono essere quelle dell'indice. */
async function dataStart(file: fs.promises.FileHandle, e: ZipEntry): Promise<number> {
  const name = Buffer.from(e.name);
  const h = await readAt(file, e.at, HEAD + name.length);
  const late = Boolean(e.flags & 8);
  const same = (b: Buffer, at: number) => b.readUInt32LE(at) === e.crc && b.readUInt32LE(at + 4) === e.packed && b.readUInt32LE(at + 8) === e.bytes;
  const empty = h.readUInt32LE(14) === 0 && h.readUInt32LE(18) === 0 && h.readUInt32LE(22) === 0;
  if (h.readUInt32LE(0) !== 0x04034b50 || h.readUInt16LE(6) !== e.flags || h.readUInt16LE(8) !== (e.stored ? 0 : 8) || h.readUInt16LE(26) !== name.length || h.readUInt16LE(28) !== 0
    || !h.subarray(HEAD).equals(name) || !(same(h, 14) || (late && empty))) throw damaged('intestazione');
  const start = e.at + HEAD + name.length;
  if (late) {
    const t = await readAt(file, start + e.packed, TAIL);
    if (t.readUInt32LE(0) !== 0x08074b50 || !same(t, 4)) throw damaged('intestazione');
  }
  return start;
}
