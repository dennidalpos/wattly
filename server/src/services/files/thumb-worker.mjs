// First page of a PDF, or an image, as a small WebP. Run by thumbnails.ts in a process of its own that stays open for the
// next files: a damaged file can stop this process, never the server. Messages: { id, file, ext, out } → { id, ok }.
// Plain JavaScript (.mjs), so it works the same from the sources and from the compiled version.
import fs from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';

/** Long side in pixels: shown at about a third, so it stays sharp on dense screens. */
const LONG_SIDE = 320;
/** Decoded images above this are refused (a small file can expand to gigabytes). */
const MAX_PIXELS = 120_000_000;

function sheet(w, h) {
  const canvas = createCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  const g = canvas.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingQuality = 'high';
  return { canvas, g };
}

async function firstPage(buf) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(buf), verbosity: 0, useSystemFonts: false });
  try {
    const page = await (await task.promise).getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: LONG_SIDE / Math.max(base.width, base.height) });
    const { canvas, g } = sheet(viewport.width, viewport.height);
    await page.render({ canvas, canvasContext: g, viewport, background: '#ffffff' }).promise;
    return canvas;
  } finally {
    await task.destroy();
  }
}

async function image(buf) {
  const img = await loadImage(buf);
  if (!(img.width > 0 && img.height > 0) || img.width * img.height > MAX_PIXELS) throw new Error('image too large');
  const k = Math.min(1, LONG_SIDE / Math.max(img.width, img.height));
  const { canvas, g } = sheet(img.width * k, img.height * k);
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

process.on('message', async ({ id, file, ext, out }) => {
  let ok = false;
  try {
    const buf = fs.readFileSync(file);
    const canvas = ext === '.pdf' ? await firstPage(buf) : await image(buf);
    // Written aside and then renamed: a half-written thumbnail is never served
    fs.writeFileSync(`${out}.tmp`, canvas.toBuffer('image/webp', 80));
    fs.renameSync(`${out}.tmp`, out);
    ok = true;
  } catch { /* unreadable file: no thumbnail */ }
  process.send({ id, ok });
});
process.on('disconnect', () => process.exit(0));
