// «Leggi testo» su un'immagine: l'OCR di Windows legge una foto PNG e una scansione in PDF con testo inventato, e il server ne ricava i dati da copiare.
// L'immagine si genera qui. Dove l'OCR di Windows non c'è la prova si salta e lo dice. Cartella dati temporanea.
// Uso (dalla cartella del progetto): node tests/image_text_e2e.mjs
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { adminSession, checker, removeData, requireServer, startServer, tempDataDir } from './helpers.mjs';

process.removeAllListeners('warning');
const DONE = 'TESTO DA IMMAGINE E2E: TUTTO OK';

/** Lingue che l'OCR di Windows sa leggere, chieste a Windows e non a Wattly: se ci sono, un errore di Wattly non deve sembrare una mancanza di Windows. */
function windowsLanguages() {
  if (process.platform !== 'win32') return [];
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = '$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]; ([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag }) -join ","';
  const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 60_000 });
  return String(r.stdout || '').trim().split(',').filter(Boolean);
}

const languages = windowsLanguages();
if (!languages.length) {
  console.log(`${DONE} (saltato: ${process.platform === 'win32' ? 'su questo Windows non c\'è una lingua per l\'OCR' : 'solo Windows'})`);
  process.exit(0);
}

const LINES = ['CONTRATTO PROVA', 'Cliente ROSSINI CARLA', 'Indirizzo VIA INVENTATA 27', 'Email carla.rossini@example.com', 'Telefono 333 1234567', 'Data 15/03/2026'];
const DATA = tempDataDir('wattly_image_text_');
const srv = startServer(DATA, 3455);
const c = checker();
const { check } = c;
try {
  const { createCanvas } = requireServer('@napi-rs/canvas');
  const { PDFDocument } = requireServer('pdf-lib');
  const page = createCanvas(1240, 1754);
  const g = page.getContext('2d');
  g.fillStyle = '#f4f2ee';
  g.fillRect(0, 0, page.width, page.height);
  g.fillStyle = '#222222';
  g.font = '36px Arial, Helvetica, sans-serif';
  LINES.forEach((line, i) => g.fillText(line, 120, 200 + i * 110));
  const png = page.toBuffer('image/png');
  const scan = await PDFDocument.create();
  scan.addPage([595, 842]).drawImage(await scan.embedPng(png), { x: 0, y: 0, width: 595, height: 842 });

  await srv.ready();
  const A = await adminSession(srv.base);
  const { client } = (await A.call('POST', '/api/clients', { clientType: 'PRIVATE', cognome: 'IMMAGINE', nome: 'PROVA' })).body;
  for (const [what, name, type, bytes] of [['foto', 'foto-di-prova.png', 'image/png', png], ['scansione in PDF', 'scansione-di-prova.pdf', 'application/pdf', await scan.save()]]) {
    const form = new FormData();
    form.append('clientId', String(client.id));
    form.append('category', 'ALTRO');
    form.append('files', new Blob([bytes], { type }), name);
    await A.call('POST', '/api/media/upload', form);
    const { media } = (await A.call('GET', `/api/clients/${client.id}`)).body;
    const item = media?.find((m) => m.originalName === name || m.mimeType === type);
    if (!item) throw new Error(`${what}: allegato non caricato`);
    const { status, body } = await A.call('POST', `/api/media/${item.id}/ocr`, { page: 1 });
    const text = String(body.text || '').replace(/\s+/g, ' ');
    check(status === 200 && body.engine === 'windows-ocr', `${what}: letta dall'OCR di Windows`, `${status} ${body.engine} (lingue: ${languages.join()})`);
    const missing = ['CONTRATTO PROVA', 'ROSSINI CARLA', 'VIA INVENTATA 27', '15/03/2026'].filter((t) => !text.includes(t));
    check(missing.length === 0, `${what}: il testo letto è quello scritto`, missing.length ? `manca ${missing.join(', ')} in: ${text}` : '');
    const chips = (body.chips || []).map((x) => `${x.label}:${x.value}`);
    check(['Tel:3331234567', 'Data:15/03/2026'].every((x) => chips.includes(x)), `${what}: telefono e data pronti da copiare`, chips.join());
    // Le parole stanno dove sono scritte: servono per selezionarle sopra l'immagine
    const word = body.words?.find((w) => w.text === 'ROSSINI');
    check(Boolean(word) && Math.abs(word.yPct - 285 / 1754) < 0.02 && word.xPct > 120 / 1240 && word.xPct < 0.35, `${what}: la parola letta è nel suo punto`, JSON.stringify(word));
  }
} catch (e) {
  check(false, 'prova interrotta', e.message);
} finally {
  srv.stop();
  await removeData(DATA);
}
console.log(c.ok ? DONE : 'TESTO DA IMMAGINE E2E: ERRORI');
process.exitCode = c.ok ? 0 : 1;
