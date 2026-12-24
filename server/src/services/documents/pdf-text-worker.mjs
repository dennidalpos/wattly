// Lettura del testo dei PDF in un thread separato: un PDF grande o difettoso non rallenta il server per gli altri utenti.
// JavaScript puro (.mjs) così funziona uguale dai sorgenti e dalla versione compilata.
import { parentPort } from 'node:worker_threads';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

async function extract(data, maxPages) {
  // pdfjs 5+ non usa più eval (opzione isEvalSupported tolta); si chiude il caricamento, non il documento (doc.destroy tolto nella 6)
  const task = getDocument({ data, verbosity: 0, useSystemFonts: false });
  const doc = await task.promise;
  try {
    const parts = [];
    const n = Math.min(doc.numPages, maxPages);
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const lines = [];
      let line = [];
      let lastY = null;
      for (const raw of tc.items) {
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

parentPort.on('message', async ({ id, data, maxPages }) => {
  try {
    parentPort.postMessage({ id, ok: true, result: await extract(data, maxPages) });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});
