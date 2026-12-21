// Text of photos and scanned PDFs, read on this computer in a separate thread (no online service, nothing downloaded).
// Engine: tesseract.js with the Italian data installed from npm; images are decoded by @napi-rs/canvas, HEIC by heic-decode.
// Plain JavaScript (.mjs), so it works the same from the sources and from the compiled version.
import { createRequire } from 'node:module';
import path from 'node:path';
import { parentPort } from 'node:worker_threads';
import { createCanvas, ImageData, loadImage } from '@napi-rs/canvas';

const require = createRequire(import.meta.url);
/** Long side of the page given to the engine: about 280 dpi on A4. Larger is slower without reading better. */
const LONG_SIDE = 3200;
/** Decoded images above this are refused (a small file can expand to gigabytes). */
const MAX_PIXELS = 120_000_000;

let engine = null;
async function getEngine() {
  if (!engine) {
    engine = (async () => {
      const { createWorker, PSM } = await import('tesseract.js');
      const langPath = path.join(path.dirname(require.resolve('@tesseract.js-data/ita/package.json')), '4.0.0_best_int');
      const w = await createWorker('ita', 1, { langPath, gzip: true, cacheMethod: 'none', errorHandler: () => undefined }, { debug_file: '/dev/null' });
      await w.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '0' });
      return w;
    })();
    engine.catch(() => { engine = null; });
  }
  return engine;
}

const checkSize = (w, h) => {
  if (!(w > 0 && h > 0) || w * h > MAX_PIXELS) throw new Error('Immagine troppo grande o non valida');
};

/** Image turned by `turns` quarter turns clockwise, long side brought to `side` (small images are enlarged up to 2 times). */
function toCanvas(src, w, h, turns = 0, side = LONG_SIDE) {
  const k = Math.min(2, side / Math.max(w, h));
  const dw = Math.max(1, Math.round(w * k));
  const dh = Math.max(1, Math.round(h * k));
  const odd = turns % 2 === 1;
  const c = createCanvas(odd ? dh : dw, odd ? dw : dh);
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.translate(c.width / 2, c.height / 2);
  g.rotate((turns * Math.PI) / 2);
  g.drawImage(src, -dw / 2, -dh / 2, dw, dh);
  return c;
}

async function decodeImage(buf, ext) {
  if (ext === '.heic' || /^ftyp(heic|heix|hevc|mif1|msf1)/.test(buf.toString('latin1', 4, 12))) {
    const { default: decode } = await import('heic-decode');
    const { width, height, data } = await decode({ buffer: buf });
    checkSize(width, height);
    const c = createCanvas(width, height);
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    return toCanvas(c, width, height);
  }
  const img = await loadImage(buf); // already turned as the EXIF data says
  checkSize(img.width, img.height);
  return toCanvas(img, img.width, img.height);
}

/** Text and mean confidence of a page; the confidence counts only on enough letters. */
async function readCanvas(canvas) {
  const w = await getEngine();
  const { data } = await w.recognize(canvas.toBuffer('image/png'));
  const chars = data.text.replace(/[^\p{L}\p{N}]/gu, '').length;
  return { text: data.text, confidence: chars >= 15 ? data.confidence : 0, chars };
}

const good = (r) => r.confidence >= 60 && r.chars >= 60;

/** Reads the page; when it is hardly readable tries it turned (sideways or upside-down photos). */
async function readPage(canvas) {
  const first = await readCanvas(canvas);
  if (good(first)) return first;
  let best = { turns: 0, score: first.confidence * Math.min(first.chars, 400) };
  for (const turns of [1, 3, 2]) {
    const r = await readCanvas(toCanvas(canvas, canvas.width, canvas.height, turns, 1600));
    const score = r.confidence * Math.min(r.chars, 400);
    if (score > best.score * 1.3) best = { turns, score };
    if (good(r)) break;
  }
  if (!best.turns) return first;
  return readCanvas(toCanvas(canvas, canvas.width, canvas.height, best.turns));
}

async function readPdf(buf, maxPages, onPage) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(buf), verbosity: 0, useSystemFonts: false });
  try {
    const doc = await task.promise;
    const pages = [];
    const count = Math.min(doc.numPages, maxPages);
    for (let i = 1; i <= count; i++) {
      onPage(i, count);
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: LONG_SIDE / Math.max(base.width, base.height) });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff' }).promise;
      page.cleanup();
      pages.push(await readPage(canvas));
    }
    return { pages, total: doc.numPages };
  } finally {
    await task.destroy();
  }
}

async function read(data, ext, maxPages, onPage) {
  const buf = Buffer.from(data);
  const { pages, total } = ext === '.pdf' ? await readPdf(buf, maxPages, onPage) : { pages: [await readPage(await decodeImage(buf, ext))], total: 1 };
  const chars = pages.reduce((n, p) => n + p.chars, 0);
  return {
    text: pages.map((p, i) => `=== PAG ${i + 1} ===\n${p.text}`).join('\n'),
    pages: total,
    confidence: chars ? Math.round(pages.reduce((n, p) => n + p.confidence * p.chars, 0) / chars) : 0
  };
}

parentPort.on('message', async ({ id, data, ext, maxPages }) => {
  try {
    parentPort.postMessage({ id, ok: true, result: await read(data, ext, maxPages, (page, pages) => parentPort.postMessage({ id, page, pages })) });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});
