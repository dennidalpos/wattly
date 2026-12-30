/**
 * File di un modulo, `<id>-<versione>.wattly-modulo`: lo scrive l'esportazione (module-export.ts) e lo rilegge l'importazione (module-reader.ts), con il
 * solo node:zlib. Formato 1.
 *
 * Senza password è uno zip. Con la password: testata di 40 byte, lo zip cifrato con AES-256-GCM, 16 byte di etichetta di autenticazione.
 *   testata   0-7 «WATTLYMD» · 8 numero di formato · 9 log2(N), 10 r, 11 p di scrypt · 12-27 sale · 28-39 iv
 *   chiave    scrypt di 32 byte della password in UTF-8, forma NFC. La testata è autenticata (AAD), quindi un byte cambiato si vede anche lì.
 *   L'etichetta sta in fondo: finché non torna, ciò che si è decifrato non è affidabile e non va usato.
 *
 * Nello zip ci sono solo file, «stored» o «deflate», senza zip64 né cifratura dello zip. Le misure vere sono nell'indice in fondo allo zip: davanti a
 * ogni voce possono essere zero, e in quel caso seguono i dati (bit 3).
 *   programma/…     la cartella del modulo, con i suoi nomi e la barra «/»
 *   <gruppo>.json   uno per gruppo presente (module-export.ts dice che cosa contengono); i nomi dei campi sono quelli delle colonne del database
 *   file/000001     documenti e PDF dei piani, senza il loro nome: lo dice il campo `file` nel JSON del gruppo
 *   elenco.json     l'ultima voce: { format, wattly, module: { id, name, version }, createdAt, groups: { <gruppo>: quantità },
 *                   files: [{ name, bytes, sha256 }] } con tutte le altre voci. Dice che il file è integro, non chi l'ha scritto
 */
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { ZipArchive } from 'archiver';
import { HttpError } from '../../middleware/auth.js';

export const FORMAT = 1;
export const MAGIC = 'WATTLYMD';
/** Testata del file con la password, e etichetta in fondo. */
export const HEADER_BYTES = 40;
export const TAG_BYTES = 16;
/** 2^17: circa 128 MB e mezzo secondo per ogni password provata. */
const SCRYPT = { log2N: 17, r: 8, p: 1 };
/** Sotto i 4 GB e le 65.535 voci oltre cui uno zip cambia forma (zip64). */
export const MAX_BYTES = 3 * 1024 ** 3;
export const MAX_ENTRIES = 60_000;

const scrypt = promisify<crypto.BinaryLike, crypto.BinaryLike, number, crypto.ScryptOptions, Buffer>(crypto.scrypt);
export const deriveKey = (password: string, salt: Buffer, { log2N, r, p }: typeof SCRYPT): Promise<Buffer> =>
  scrypt(password.normalize('NFC'), salt, 32, { N: 2 ** log2N, r, p, maxmem: 256 * 1024 ** 2 });

/** Nomi che su Windows non si possono scrivere, o si scriverebbero altrove. */
export const BAD_NAME = /[\\:*?"<>|\u0000-\u001f]|[. ]$|^(con|prn|aux|nul|conin\$|conout\$|com[\d¹²³]|lpt[\d¹²³]) *(\.|$)/i; // eslint-disable-line no-control-regex

/** Un altro archivio di Wattly con questa stessa forma (i profili) ha la sua sigla e il suo avviso di file troppo grande. */
export interface FileKind { magic: string; tooLarge: string }
export const MODULE_KIND: FileKind = { magic: MAGIC, tooLarge: 'Troppi dati per un file solo (al massimo 3 GB): togli «CTE e documenti» e riprova' };

/** Cifra ciò che passa, con la testata davanti e l'etichetta in fondo. */
async function sealWith(password: string, magic: string): Promise<(source: AsyncIterable<Buffer>) => AsyncGenerator<Buffer>> {
  const { log2N, r, p } = SCRYPT;
  const [salt, iv] = [crypto.randomBytes(16), crypto.randomBytes(12)];
  const header = Buffer.concat([Buffer.from(magic, 'latin1'), Buffer.from([FORMAT, log2N, r, p]), salt, iv]);
  const key = await deriveKey(password, salt, SCRYPT);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(header);
  return async function* seal(source) {
    yield header;
    for await (const chunk of source) yield cipher.update(chunk);
    yield Buffer.concat([cipher.final(), cipher.getAuthTag()]);
  };
}

/** Prima di cominciare: un file che poi non si potrebbe rileggere non si scrive. */
export function refuseTooLarge(bytes: number, entries: number, kind = MODULE_KIND): void {
  if (bytes > MAX_BYTES || entries > MAX_ENTRIES) throw new HttpError(413, kind.tooLarge);
}

export interface ModuleFileWriter {
  text(name: string, content: string): Promise<void>;
  /** `label` = come si chiama per l'utente. Falso se il file non c'è più: la voce non si scrive. */
  file(name: string, from: string, label: string): Promise<boolean>;
}

/**
 * Scrive il file in `target`, un pezzo per volta. `fill` aggiunge le voci e restituisce le quantità dei gruppi. Con un errore, o con `signal`, si
 * ferma tutto: ciò che resta in `target` è da buttare.
 */
export async function writeModuleFile(target: string, password: string, head: object, signal: AbortSignal, fill: (w: ModuleFileWriter) => Promise<Record<string, object>>, kind = MODULE_KIND): Promise<void> {
  const stop = new AbortController();
  const zip = new ZipArchive({ zlib: { level: 6 } });
  const seal = password ? await sealWith(password, kind.magic) : null;
  const out = fs.createWriteStream(target, { flags: 'wx', mode: 0o600 });
  const options = { signal: AbortSignal.any([signal, stop.signal]) };
  const written = seal ? pipeline(zip, seal, out, options) : pipeline(zip, out, options);
  // Un errore arrivato tra una voce e l'altra lo trova chi aspetta dopo: nel frattempo non è «non gestito»
  written.catch(() => {});
  zip.on('error', () => {});
  const files: Array<{ name: string; bytes: number; sha256: string }> = [];
  let total = 0;

  async function add(name: string, content: AsyncIterable<Buffer> | Buffer[]): Promise<void> {
    refuseTooLarge(total, files.length + 1, kind);
    const hash = crypto.createHash('sha256');
    let bytes = 0;
    const source = Readable.from((async function* measured() {
      for await (const chunk of content) {
        hash.update(chunk);
        bytes += chunk.length;
        refuseTooLarge(total + bytes, 0, kind);
        yield chunk;
      }
    })(), { objectMode: false });
    try {
      // archiver non dice se si è fermato chi legge o chi scrive il file: si guardano tutti e tre
      const stopped = new Promise<never>((_, reject) => { source.once('error', reject); });
      const done = Promise.race([once(zip, 'entry'), stopped, written]);
      zip.append(source, { name });
      await done;
    } finally { source.destroy(); }
    total += bytes;
    files.push({ name, bytes, sha256: hash.digest('hex') });
  }

  try {
    const groups = await fill({
      text: (name, content) => add(name, [Buffer.from(content)]),
      async file(name, from, label) {
        let handle: fs.promises.FileHandle;
        try { handle = await fs.promises.open(from, 'r'); } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
          throw unreadable(label, e);
        }
        const content = handle.createReadStream();
        content.once('error', () => {});
        try { await add(name, content); } catch (e) { throw content.errored ? unreadable(label, e) : e; } finally { content.destroy(); }
        return true;
      }
    });
    await add('elenco.json', [Buffer.from(JSON.stringify({ format: FORMAT, ...head, createdAt: new Date().toISOString(), groups, files }))]);
    await Promise.all([zip.finalize(), written]);
  } catch (e) {
    stop.abort();
    await written.catch(() => {});
    if ((e as NodeJS.ErrnoException).code === 'ENOSPC') throw new HttpError(507, 'Spazio sul disco esaurito: liberane e riprova');
    throw e;
  }
}

function unreadable(label: string, cause: unknown): HttpError {
  console.error('[Moduli] File da esportare non letto:', (cause as Error).message);
  return new HttpError(409, `Il file «${label}» non si legge: forse lo sta usando un altro programma. Riprova tra poco`);
}
