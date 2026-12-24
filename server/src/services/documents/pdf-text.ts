// Lettura del testo di un PDF (solo PDF con testo: per le scansioni restituisce poco o nulla).
// Motore: pdfjs-dist (puro JavaScript, nessun modulo nativo), eseguito in un thread separato (pdf-text-worker.mjs)
// con un tempo massimo per documento; se il thread non è disponibile si legge nel processo principale.
import path from 'node:path';
import { Worker } from 'node:worker_threads';

export interface PdfTextResult {
  text: string;
  pages: number;
  chars: number;
}

interface TextItemLike {
  str?: string;
  transform?: number[];
}

const TIMEOUT_MS = 60_000;
const WORKER_FILE = path.join(import.meta.dirname, 'pdf-text-worker.mjs');

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (r: PdfTextResult) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

function failAll(err: Error) {
  for (const [, p] of pending) { clearTimeout(p.timer); p.reject(err); }
  pending.clear();
}

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(WORKER_FILE);
  w.on('message', (m: { id: number; ok: boolean; result?: PdfTextResult; error?: string }) => {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.ok && m.result) p.resolve(m.result);
    else p.reject(new Error(m.error || 'Lettura PDF non riuscita'));
  });
  w.on('error', (e) => { failAll(e); worker = null; });
  w.on('exit', () => { failAll(new Error('Lettura PDF interrotta')); worker = null; });
  w.unref(); // dopo i gestori: aggiungerne uno terrebbe aperto il processo
  worker = w;
  return w;
}

/** Ricostruisce le righe del PDF raggruppando i frammenti per coordinata verticale. */
export async function extractPdfText(data: Uint8Array, maxPages = 8): Promise<PdfTextResult> {
  let w: Worker;
  try { w = getWorker(); } catch { return extractInProcess(data, maxPages); }
  const id = ++seq;
  return new Promise<PdfTextResult>((resolve, reject) => {
    const timer = setTimeout(() => {
      // Documento che non finisce: si ferma il thread (ne parte uno nuovo alla prossima lettura)
      pending.delete(id);
      reject(new Error('Lettura PDF troppo lunga: interrotta'));
      void w.terminate();
    }, TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    // copia del buffer: pdfjs lo trasferisce
    w.postMessage({ id, data: new Uint8Array(data), maxPages });
  });
}

/** Lettura nel processo principale (riserva se il thread non si avvia). */
async function extractInProcess(data: Uint8Array, maxPages: number): Promise<PdfTextResult> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(data), verbosity: 0, useSystemFonts: false });
  const doc = await task.promise;
  try {
    const parts: string[] = [];
    const n = Math.min(doc.numPages, maxPages);
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const lines: string[] = [];
      let line: string[] = [];
      let lastY: number | null = null;
      for (const raw of tc.items as TextItemLike[]) {
        if (typeof raw.str !== 'string' || !raw.transform) continue;
        const y = Math.round(raw.transform[5]);
        if (lastY !== null && Math.abs(y - lastY) > 2) { lines.push(line.join(' ')); line = []; }
        const s = raw.str.trim();
        if (s) line.push(s);
        lastY = y;
      }
      if (line.length) lines.push(line.join(' '));
      parts.push(`=== PAG ${i} ===\n` + lines.filter(Boolean).join('\n'));
      page.cleanup();
    }
    const text = parts.join('\n');
    return { text, pages: doc.numPages, chars: text.replace(/=== PAG \d+ ===|\s/g, '').length };
  } finally {
    await task.destroy();
  }
}
