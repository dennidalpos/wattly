/**
 * Apre un file scritto dall'esportazione (forma in module-file.ts) in una cartella provvisoria, e ne controlla forma, misure e impronte. Non guarda che
 * cosa dicono i dati dei gruppi (module-content.ts) e non esegue niente. Un file con la password si decifra prima tutto: finché l'etichetta in
 * fondo non torna, ciò che ne esce non si legge.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { HttpError } from '../../middleware/auth.js';
import { type Manifest, manifestOf, ModuleProblem, versionProblem } from '../../plugins/loader.js';
import { GROUP_IDS, type GroupId } from './module-export.js';
import { BAD_NAME, deriveKey, FORMAT, HEADER_BYTES, MAGIC, MAX_BYTES, MAX_ENTRIES, TAG_BYTES } from './module-file.js';
import { damaged, type ZipEntry, ZipReader } from './zip-reader.js';

const MANIFEST_BYTES = 64 * 1024;
const LIST_BYTES = 16 * 1024 ** 2;
/** Un gruppo si legge tutto in memoria. */
const GROUP_BYTES = 64 * 1024 ** 2;

/** Zip senza password (falso) o file cifrato (vero); altro non è un file di Wattly. */
export async function needsPassword(file: string): Promise<boolean> {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEADER_BYTES), 0, HEADER_BYTES, 0);
    if (bytesRead === HEADER_BYTES && buffer.toString('latin1', 0, MAGIC.length) === MAGIC) {
      if (buffer[8] !== FORMAT) throw new HttpError(400, 'Questo file è di una versione più nuova di Wattly: aggiorna Wattly, poi riprova');
      return true;
    }
    if (bytesRead < 4 || buffer.readUInt32LE(0) !== 0x04034b50) throw damaged('formato');
    return false;
  } finally { await handle.close(); }
}

/** Decifra `source` in `target`. Con un errore `target` è da buttare. */
export async function decryptFile(source: string, target: string, password: string, signal: AbortSignal): Promise<void> {
  const { size } = await fs.promises.stat(source);
  if (size < HEADER_BYTES + TAG_BYTES) throw damaged('troncato');
  const handle = await fs.promises.open(source, 'r');
  const [header, tag] = [Buffer.alloc(HEADER_BYTES), Buffer.alloc(TAG_BYTES)];
  try {
    await handle.read(header, 0, HEADER_BYTES, 0);
    await handle.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
  } finally { await handle.close(); }
  const cost = { log2N: header[9], r: header[10], p: header[11] };
  // Li sceglie chi ha scritto il file: più alti terrebbero occupata tutta la memoria. Con 2^17 e 8 sono 128 MB
  if (cost.log2N < 14 || cost.log2N > 17 || cost.r !== 8 || cost.p !== 1) throw damaged('scrypt');
  const key = await deriveKey(password, header.subarray(12, 28), cost);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, header.subarray(28, 40), { authTagLength: TAG_BYTES }).setAAD(header).setAuthTag(tag);
  try {
    await pipeline(fs.createReadStream(source, { start: HEADER_BYTES, end: size - TAG_BYTES - 1 }), decipher, fs.createWriteStream(target, { flags: 'wx', mode: 0o600 }), { signal });
  } catch (e) {
    if (signal.aborted || (e as NodeJS.ErrnoException).syscall) throw e;
    throw new HttpError(400, 'La password del file è sbagliata, oppure il file è rovinato', { field: 'filePassword' });
  }
}

const listSchema = z.object({
  format: z.number().int(),
  module: z.object({ id: z.string(), name: z.string(), version: z.string() }),
  files: z.array(z.object({ name: z.string().max(400), bytes: z.number().int().min(0).max(MAX_BYTES), sha256: z.string().regex(/^[0-9a-f]{64}$/) })).max(MAX_ENTRIES)
});

export interface ModuleFile {
  manifest: Manifest;
  /** Impronta di ogni file, con il nome che ha nello zip: `programma/…` e `file/000001` sono anche i percorsi nella cartella provvisoria */
  hashes: Map<string, string>;
  bytes: Map<string, number>;
  /** Il JSON dei gruppi presenti, ancora da controllare */
  groups: Map<GroupId, unknown>;
}

export const parseJson = (b: Buffer): unknown => {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b)); } catch { throw damaged('json'); }
};

/** Controlla tutto lo zip e lo scompatta in `dir`, che è vuota: prima l'elenco e `modulo.json`, così un file da rifiutare si rifiuta subito. */
export async function unpack(zipFile: string, dir: string, signal: AbortSignal): Promise<ModuleFile> {
  const zip = await ZipReader.open(zipFile);
  try {
    const listed = zip.entries.get('elenco.json');
    if (!listed || zip.last !== 'elenco.json') throw damaged('elenco');
    const raw = parseJson(await zip.buffer(listed, LIST_BYTES));
    if (Number((raw as { format?: unknown } | null)?.format) > FORMAT) throw new HttpError(400, 'Questo file è di una versione più nuova di Wattly: aggiorna Wattly, poi riprova');
    const parsed = listSchema.safeParse(raw);
    if (!parsed.success || parsed.data.format !== FORMAT) throw damaged('elenco');
    const list = parsed.data;
    const hashes = new Map(list.files.map((f) => [f.name, f.sha256]));
    // Stesse voci da una parte e dall'altra, con le stesse misure
    if (hashes.size !== list.files.length || hashes.size !== zip.entries.size - 1 || list.files.some((f) => zip.entries.get(f.name)?.bytes !== f.bytes)) throw damaged('elenco');
    const groupOf = (name: string) => GROUP_IDS.find((g) => name === `${g}.json`);
    for (const name of hashes.keys()) if (!name.startsWith('programma/') && !/^file\/\d{6}$/.test(name) && !groupOf(name)) throw damaged('voce sconosciuta');
    if ([...hashes.keys()].some((n) => n.startsWith('programma/') && n.toLowerCase().split('/').includes('node_modules'))) {
      throw new HttpError(400, 'Nel programma del modulo c\'è una cartella node_modules: non si può importare');
    }

    const hashed = async (e: ZipEntry, max: number): Promise<Buffer> => {
      const b = await zip.buffer(e, max);
      if (crypto.createHash('sha256').update(b).digest('hex') !== hashes.get(e.name)) throw damaged('impronta');
      return b;
    };
    const manifestEntry = zip.entries.get('programma/modulo.json');
    if (!manifestEntry || !zip.entries.has('programma/index.js')) throw damaged('programma');
    const manifest = checkedManifest((await hashed(manifestEntry, MANIFEST_BYTES)).toString('utf8'), list.module);

    const groups = new Map<GroupId, unknown>();
    for (const g of GROUP_IDS) {
      const e = zip.entries.get(`${g}.json`);
      if (e) groups.set(g, parseJson(await hashed(e, GROUP_BYTES)));
    }
    for (const e of zip.entries.values()) {
      if (e === listed || groupOf(e.name)) continue;
      signal.throwIfAborted();
      const target = path.join(dir, ...e.name.split('/'));
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      const hash = crypto.createHash('sha256');
      // `wx`: un nome che il disco considera uguale a un altro non lo sostituisce
      const out = await fs.promises.open(target, 'wx', 0o600);
      try {
        for await (const piece of zip.content(e)) { hash.update(piece); await out.writeFile(piece); }
        await out.sync();
      } finally { await out.close(); }
      if (hash.digest('hex') !== hashes.get(e.name)) throw damaged('impronta');
    }
    return { manifest, hashes, bytes: new Map(list.files.map((f) => [f.name, f.bytes])), groups };
  } finally { await zip.close(); }
}

function checkedManifest(text: string, listed: { id: string; name: string; version: string }): Manifest {
  let m: Manifest;
  try { m = manifestOf(text); } catch (e) {
    if (!(e instanceof ModuleProblem)) throw e;
    throw new HttpError(400, `Questo modulo non si può importare. ${e.message}`);
  }
  if (m.id !== listed.id || m.name !== listed.name || m.version !== listed.version) throw damaged('elenco');
  if (BAD_NAME.test(m.id)) throw new HttpError(400, `Questo modulo non si può importare: Windows non accetta una cartella che si chiama «${m.id}»`);
  const problem = versionProblem(m);
  if (problem) throw new HttpError(409, `Questo modulo non si può importare. ${problem}`);
  return m;
}
