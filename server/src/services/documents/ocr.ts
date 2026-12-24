// Text of photos and scanned PDFs (OCR): one document at a time in a separate thread (ocr-worker.mjs), so the server keeps
// answering. The thread takes a few hundred MB: it is closed after some minutes without work.
import path from 'node:path';
import { Worker } from 'node:worker_threads';

export interface OcrResult {
  text: string;
  /** Pages of the document (only the first ones are read). */
  pages: number;
  /** Mean confidence of the engine, 0-100. */
  confidence: number;
}

export interface OcrProgress {
  /** Documents to finish before this one; 0 = being read. */
  ahead: number;
  /** Page being read and pages that will be read; 0 until the document is open. */
  page: number;
  pages: number;
}

export interface OcrOptions {
  onProgress?: (p: OcrProgress) => void;
  /** The reader left: a waiting document leaves the queue, the one being read is stopped. */
  signal?: AbortSignal;
}

interface Job {
  onProgress?: (p: OcrProgress) => void;
  data: Uint8Array;
  ext: string;
  resolve: (r: OcrResult) => void;
  reject: (e: Error) => void;
}

const WORKER_FILE = path.join(import.meta.dirname, 'ocr-worker.mjs');
/** Longest time for one document, waiting in the queue excluded. */
const TIMEOUT_MS = 180_000;
const IDLE_MS = 3 * 60_000;
const MAX_WAITING = 10;
/** The client and supply data are on the first pages: in a sample of long scans no code appeared only after the fourth, and each page takes 5-10 s. */
const MAX_PAGES = 4;

const waiting: Job[] = [];
let current: Job | null = null;
let worker: Worker | null = null;
let timer: NodeJS.Timeout | undefined;
let seq = 0;

function stopWorker(): void {
  const w = worker;
  worker = null;
  void w?.terminate();
}

function finish(done: (job: Job) => void): void {
  const job = current;
  clearTimeout(timer);
  current = null;
  if (job) done(job);
  next();
}

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(WORKER_FILE, { stdout: true, stderr: true }); // engine messages stay out of the server log
  w.stdout.resume();
  w.stderr.resume();
  w.on('message', (m: { id: number; ok: boolean; result?: OcrResult; error?: string; page?: number; pages?: number }) => {
    if (w !== worker || m.id !== seq || !current) return;
    if (m.page) { current.onProgress?.({ ahead: 0, page: m.page, pages: m.pages || m.page }); return; }
    finish((job) => (m.ok && m.result ? job.resolve(m.result) : job.reject(new Error(m.error || 'Lettura non riuscita'))));
  });
  const lost = (e: Error) => {
    if (w !== worker) return;
    worker = null;
    finish((job) => job.reject(e));
  };
  w.on('error', lost);
  w.on('exit', () => lost(new Error('Lettura interrotta')));
  w.unref();
  worker = w;
  return w;
}

function next(): void {
  if (current) return;
  current = waiting.shift() || null;
  if (!current) {
    timer = setTimeout(stopWorker, IDLE_MS);
    timer.unref();
    return;
  }
  current.onProgress?.({ ahead: 0, page: 0, pages: 0 });
  tellQueue();
  clearTimeout(timer);
  timer = setTimeout(() => {
    stopWorker();
    finish((job) => job.reject(new Error('Lettura troppo lunga: interrotta')));
  }, TIMEOUT_MS);
  getWorker().postMessage({ id: ++seq, data: current.data, ext: current.ext, maxPages: MAX_PAGES });
}

const tellQueue = () => waiting.forEach((j, i) => j.onProgress?.({ ahead: i + 1, page: 0, pages: 0 }));

function cancel(job: Job): void {
  if (job === current) {
    stopWorker();
    finish((j) => j.reject(new Error('Lettura annullata')));
    return;
  }
  const i = waiting.indexOf(job);
  if (i < 0) return;
  waiting.splice(i, 1);
  job.reject(new Error('Lettura annullata'));
  tellQueue();
}

/** Reads a photo or a scanned PDF; `ext` is the lowercase extension with the dot. */
export function ocrDocument(data: Uint8Array, ext: string, { onProgress, signal }: OcrOptions = {}): Promise<OcrResult> {
  if (signal?.aborted) return Promise.reject(new Error('Lettura annullata'));
  if (waiting.length >= MAX_WAITING) return Promise.reject(new Error('Troppi documenti in lettura'));
  return new Promise((resolve, reject) => {
    const job: Job = { data: new Uint8Array(data), ext, onProgress, resolve, reject };
    signal?.addEventListener('abort', () => cancel(job), { once: true });
    waiting.push(job);
    tellQueue();
    next();
  });
}
