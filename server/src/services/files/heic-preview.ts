// Preview of the HEIC photos, which browsers do not draw: a JPEG made on request by a separate process (heic-preview.mjs),
// one at a time, with a time limit. The original file is only read and the JPEG is not saved.
// A photo not archived yet stays in memory: it reaches the process through its standard input, never through a file.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from '../../middleware/auth.js';

const SCRIPT = path.join(import.meta.dirname, 'heic-preview.mjs');
const TIMEOUT_MS = 60_000;
/** Same limit as the uploads: files put in the archive another way can be larger. */
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_WAITING = 10;

let busy = false;
const waiting: Array<() => void> = [];

function convert(photo: string | Buffer, timeout: number, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, typeof photo === 'string' ? [SCRIPT, photo] : [SCRIPT], { encoding: 'buffer', timeout, killSignal: 'SIGKILL', maxBuffer: MAX_BYTES, windowsHide: true, signal }, (err, stdout, stderr) => {
      if (!err) { resolve(stdout); return; }
      if (signal?.aborted) reject(err);
      else if (err.killed) reject(new HttpError(504, 'Anteprima non disponibile: la conversione della foto richiede troppo tempo. Il file originale si può scaricare.'));
      else if (err.code === 2) reject(new HttpError(413, 'Anteprima non disponibile: la foto è troppo grande. Il file originale si può scaricare.'));
      // 1 = the converter itself does not work; anything else = it stopped on this file
      else if (err.code === 1 || typeof err.code === 'string') reject(new Error(`Conversione HEIC non avviata: ${stderr.toString('utf8').slice(0, 2000) || err.code}`));
      else reject(new HttpError(422, 'Anteprima non disponibile: la foto è danneggiata o non è un vero file HEIC. Il file originale si può scaricare.'));
    });
    // A process that stops before reading everything closes the pipe: the answer above already says why
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(typeof photo === 'string' ? undefined : photo);
  });
}

/** JPEG of a HEIC photo (path of the file, or its content), long side 2000 pixels at most. `signal`: whoever asked has left, the conversion stops. */
export async function heicPreview(photo: string | Buffer, { signal, timeout = TIMEOUT_MS }: { signal?: AbortSignal; timeout?: number } = {}): Promise<Buffer> {
  if ((typeof photo === 'string' ? (await fs.promises.stat(photo)).size : photo.length) > MAX_BYTES) {
    throw new HttpError(413, 'Anteprima non disponibile: la foto è troppo grande. Il file originale si può scaricare.');
  }
  signal?.throwIfAborted();
  if (busy) {
    if (waiting.length >= MAX_WAITING) throw new HttpError(503, 'Troppe anteprime in preparazione: riprovare tra poco.');
    // The place passes from one to the next: busy stays true. Whoever leaves while waiting frees the place in the queue at once
    await new Promise<void>((resolve, reject) => {
      const leave = () => { waiting.splice(waiting.indexOf(go), 1); reject(signal!.reason); };
      const go = () => { signal?.removeEventListener('abort', leave); resolve(); };
      waiting.push(go);
      signal?.addEventListener('abort', leave, { once: true });
    });
  }
  busy = true;
  try {
    signal?.throwIfAborted();
    return await convert(photo, timeout, signal);
  } finally {
    const next = waiting.shift();
    if (next) next(); else busy = false;
  }
}
