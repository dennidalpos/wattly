// Inventario di PDA, CTE e altri documenti dei fornitori: per ogni PDF che cosa permette di scriverci sopra (campi, caselle, pettini, righe),
// di quale argomento (IBAN, privacy, firma...) e quali punti riempie già Wattly. Con l'inventario del mese prima scrive anche che cosa è cambiato.
// Legge soltanto: può lavorare anche sulla cartella dati in uso. Il risultato contiene materiale dei fornitori: tenerlo fuori da Git.
// Uso (dopo `npm run build:server`):  node scripts/inventario-moduli.mjs <cartella dati> <cartella di uscita> [inventario.json precedente]
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';

const NM = path.join(import.meta.dirname, '..', 'server', 'node_modules');
const round = (n) => Math.round(n * 10) / 10;
const clean = (s) => s.replace(/\p{Cc}/gu, ' ').replace(/[_.…]{3,}/g, ' ').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------------------------- argomenti

/** Il primo che corrisponde vince: prima i più precisi. */
const AREAS = [
  ['Firma', /\bfirm[ae]\b|firmatario|timbro|signature|sottoscrizion/i],
  ['Privacy e consensi', /privacy|consens|marketing|profilazion|soggetti terzi|\bterzi\b|acconsent|trattamento dei dati|\bcons[A-Z]/i],
  ['Ripensamento', /ripensamento|recesso/i],
  ['IBAN e addebito', /\biban|sepa|\bsdd\b|\brid\b|addebito|correntista|intestatario del conto|conto corrente|\bcin\b|\babi\b|\bcab\b|\bbic\b|swift|debitore/i],
  ['Pagamento e bolletta', /bollettino|pagament|bolletta|fattura|recapito|codice (ufficio|destinatario)|\bsdi\b|\bfatt[A-Z]/i],
  ['Offerta', /offerta|prodotto|listino|\bcte|codice promo|prezzo|opzione tariff/i],
  ['Gas', /\bpdr|\bgas|smc|\bremi\b|contatore|matricola|cottura|riscaldamento|acqua calda/i],
  ['Luce', /\bpod\b|\bluce|energia elettrica|kwh?|potenza|tensione|\bbt\b|\bmt\b/i],
  ['Immobile e catasto', /catast|foglio|particella|subalterno|immobile|proprietari|locazion|conduttore|comodat|abitazione/i],
  ['Documento', /\bdoc[A-Z]|documento|carta d.identit|rilasciat|passaporto|patente/i],
  ['Contatti', /e-?mail|\bpec\b|cellulare|telefon|\btel\b|\bfax\b|contatt/i],
  ['Azienda', /ragione sociale|partita iva|p\.? ?iva|\bpiva|ateco|legale rappresentante|\brapp[A-Z]|forma giuridica|condominio|amministratore|\bcfAzienda/i],
  ['Indirizzo', /indirizzo|\bvia\b|civico|\bn\.?c\b|\bcap\b|comune|provincia|\bprov\b|localit|residen|sede legale|\bres[A-Z]|\bforn[A-Z]/i],
  ['Cliente', /cognome|\bnome\b|codice fiscale|\bc\.? ?f\b|nat[oa] |nascita|sesso|\bnomeCognome|intestatario|sottoscritt/i],
  ['Agente e agenzia', /agente|agenzia|venditore|incaricat|\bcodice contratto/i],
  ['Tipo di richiesta', /switch|voltura|subentro|attivazione|cambio fornitore|nuova fornitura|mercato/i],
  ['Data e luogo', /\bdata\b|luogo|\boggi/i]
];
const areaOf = (...texts) => { for (const t of texts) if (t) for (const [name, re] of AREAS) if (re.test(t)) return name; return 'Altro'; };

/** Dalle chiavi dei dati: `luceVia` e `gasCap` sono indirizzi, `pagamentoSdd` è l'addebito. */
const keysArea = (keys) => (keys.some((k) => /^iban|^sepa|Sdd$/.test(k)) ? 'IBAN e addebito' : keys.some((k) => /(Via|Civico|Cap|Comune|Prov|Indirizzo\w*)$/.test(k) && !k.startsWith('nascita')) ? 'Indirizzo'
  : areaOf(...keys.map((k) => ({ cf: 'codice fiscale', oggi: 'data', oggiOra: 'data' })[k] ?? k)));

/** Quadratino scritto come carattere: nei caratteri di simboli arriva come una lettera sola prima dell'etichetta. */
const BOX = /^\s*(?:[□☐❏❑❒◻◯○\uf06f\uf0a8\uf071\uf0a3\uf072]|[wqo¨](?=\s|$))/;
const BOX_CUT = /(?:^|\s)(?:[□☐❏❑❒◻◯○\uf06f\uf0a8\uf071\uf0a3\uf072]|[wq¨](?=\s|$))/;

const MONEY = /€\s*\/|euro\s*\/|\/\s?(kwh|smc|anno|mese|pdr|pod)\b|\bpun\b|\bpsv\b|spread|codice offerta|valid[aoe] (dal|fino|per)|scadenz|durata|penal|deposito|bonus|sconto/i;

// ---------------------------------------------------------------------------------------------- analisi di un PDF

async function analyse(file) {
  const lib = await import(pathToFileURL(path.join(NM, 'pdfjs-dist/legacy/build/pdf.mjs')).href);
  const { OPS, Util } = lib;
  const task = lib.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0, standardFontDataUrl: `${NM.replaceAll('\\', '/')}/pdfjs-dist/standard_fonts/` });
  const doc = await task.promise;
  const out = { pages: doc.numPages, scans: [], lines: [], points: [] };
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const v = page.getViewport({ scale: 1 });
    const H = v.height;
    const words = (await page.getTextContent()).items.filter((i) => i.str?.trim()).map((i) => { const t = Util.transform(v.transform, i.transform); return { s: i.str, x: t[4], y: H - t[5], w: i.width, h: Math.hypot(t[2], t[3]) }; });
    const rows = [];
    for (const w of [...words].sort((a, b) => b.y - a.y || a.x - b.x)) { const r = rows.at(-1); if (r && Math.abs(r.y - w.y) < 2.5) r.words.push(w); else rows.push({ y: w.y, words: [w] }); }
    for (const r of rows) { r.words.sort((a, b) => a.x - b.x); const t = clean(r.words.map((w) => w.s).join(' ')); if (t) out.lines.push(`${n}| ${t}`); }

    const points = [];
    const add = (kind, x, y, w, h, extra = {}) => points.push({ kind, page: n, x: round(x), y: round(y), w: round(w), h: round(h), ...extra });

    // Campi compilabili del PDF
    for (const a of await page.getAnnotations()) {
      if (a.subtype !== 'Widget' || !a.fieldName || a.pushButton) continue;
      const [x0, y0] = v.convertToViewportPoint(a.rect[0], a.rect[1]);
      const [x1, y1] = v.convertToViewportPoint(a.rect[2], a.rect[3]);
      const kind = a.fieldType === 'Sig' ? 'firma digitale' : a.checkBox || a.radioButton ? 'casella' : a.fieldType === 'Ch' ? 'elenco' : a.comb ? 'pettine' : 'campo';
      add(kind, Math.min(x0, x1), H - Math.max(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0), { field: a.fieldName, ...(a.maxLen ? { cells: a.maxLen } : {}), ...(a.buttonValue ?? a.exportValue ? { option: String(a.buttonValue ?? a.exportValue) } : {}) });
    }
    const widgets = points.length;

    // Disegno: tratti verticali, linee orizzontali e riquadri piccoli
    const ops = await page.getOperatorList();
    let m = [1, 0, 0, 1, 0, 0];
    let images = 0;
    const stack = []; const ticks = []; const lines = []; const boxes = [];
    const pt = (x, y) => { const t = Util.transform(v.transform, m); return [t[0] * x + t[2] * y + t[4], H - (t[1] * x + t[3] * y + t[5])]; };
    const shape = (pts) => {
      const p = pts.map(([x, y]) => pt(x, y));
      // Una spezzata aperta (la prima casella di un pettine è spesso una L) vale come tratti separati
      if (p.length === 3) { shape(pts.slice(0, 2)); shape(pts.slice(1)); return; }
      const [xs, ys] = [p.map((q) => q[0]), p.map((q) => q[1])];
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const [w, h] = [x1 - x0, y1 - y0];
      // Nei riquadri e nei cerchi ogni punto sta sul bordo; nelle lettere di un logo no
      if (p.length >= 4 && w >= 5 && h >= 5 && !p.every(([x, y]) => Math.min(x - x0, x1 - x, y - y0, y1 - y) < 0.7)) return;
      if (p.length >= 4 && w >= 5 && w <= 24 && h >= 5 && h <= 24) boxes.push({ x: x0, y: y0, w, h });
      else if (w < 1.3 && h >= 4 && h <= 24) ticks.push({ x: (x0 + x1) / 2, y: y0, h });
      else if (h < 1.3 && w >= 30) lines.push({ x: x0, y: y0, w });
      else if (p.length >= 4 && w >= 30 && h >= 9 && h <= 30) boxes.push({ x: x0, y: y0, w, h, wide: true });
    };
    ops.fnArray.forEach((fn, k) => {
      const a = ops.argsArray[k];
      if (fn === OPS.save) stack.push(m);
      else if (fn === OPS.restore) m = stack.pop() ?? m;
      else if (fn === OPS.transform) m = Util.transform(m, a);
      else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (a[0]) m = Util.transform(m, a[0]); }
      else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() ?? m;
      else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) images++;
      else if (fn === OPS.constructPath) {
        const q = a[1]?.[0];
        if (!q) return;
        let sub = [];
        for (let i = 0; i < q.length;) {
          const o = q[i++];
          if (o === 0) { if (sub.length > 1) shape(sub); sub = [[q[i++], q[i++]]]; }
          else if (o === 1) sub.push([q[i++], q[i++]]);
          else if (o === 2) { i += 4; sub.push([q[i++], q[i++]]); }
          else if (o === 3) { i += 2; sub.push([q[i++], q[i++]]); }
          else if (o !== 4) break;
        }
        if (sub.length > 1) shape(sub);
      }
    });
    if (images && words.reduce((c, w) => c + w.s.trim().length, 0) < 60) out.scans.push(n);

    // Tratti o riquadri uguali a passo costante: un pettine. Riquadri soli e quasi quadrati: caselle da segnare
    const runs = (list, min) => {
      const used = new Set(); const found = [];
      const sorted = [...list].sort((a, b) => a.y - b.y || a.x - b.x).filter((b, i, all) => !all.slice(Math.max(0, i - 6), i).some((c) => Math.abs(c.x - b.x) < 1.5 && Math.abs(c.y - b.y) < 1.5));
      for (const first of sorted) {
        if (used.has(first)) continue;
        const same = sorted.filter((b) => !used.has(b) && Math.abs(b.y - first.y) < 3 && b.x >= first.x).sort((a, b) => a.x - b.x);
        const run = [first];
        let pitch = 0;
        for (const b of same.slice(1)) {
          const step = b.x - run.at(-1).x;
          if (step < 3) continue;
          // Può mancare un tratto, disegnato in altro modo: il passo doppio continua lo stesso pettine
          if (step < 6 || step > 48 || (pitch ? Math.abs(step - pitch) > 2 && Math.abs(step - 2 * pitch) > 2 : step > 24)) break;
          pitch ||= step;
          run.push(b);
        }
        run.pitch = pitch;
        if (run.length >= min) { run.forEach((b) => used.add(b)); found.push(run); }
      }
      return { found, rest: sorted.filter((b) => !used.has(b)) };
    };
    const small = runs(boxes.filter((b) => !b.wide), 4);
    for (const r of small.found) { const l = r.at(-1); add('pettine', r[0].x, r[0].y, l.x + l.w - r[0].x, r[0].h, { cells: Math.round((l.x - r[0].x) / r.pitch) + 1 }); }
    for (const b of small.rest) if (Math.abs(b.w - b.h) < 3.5 && b.w <= 16 && !words.some((w) => /\p{L}{3}/u.test(w.s) && w.x < b.x + b.w - 1 && w.x + w.w > b.x + 1 && w.y > b.y - 1 && w.y < b.y + b.h - 2)) add('casella', b.x, b.y, b.w, b.h);
    for (const r of runs(ticks, 3).found) if (r.length > 4 || words.some((w) => Math.abs(w.y - r[0].y) < 8 && w.x < r[0].x && r[0].x - w.x - w.w < 25)) add('pettine', r[0].x, r[0].y, r.at(-1).x - r[0].x, r[0].h, { cells: Math.round((r.at(-1).x - r[0].x) / r.pitch) });

    // Scritte: quadratini del carattere e righe di trattini o puntini
    for (const w of words) {
      if (/^[\s]*[□☐❏❑❒◻◯○\uf06f\uf0a8\uf071\uf0a3\uf072]/.test(w.s)) add('casella', w.x, w.y, w.h, w.h);
      // Punti e spazi occupano circa metà di una lettera; l'etichetta è quella scritta subito prima, nello stesso pezzo di testo
      const width = (t) => Array.from(t).reduce((a, c) => a + (/[.\s,'il]/.test(c) ? 0.5 : 1), 0);
      const unit = w.w / width(w.s);
      let from = 0;
      for (const run of w.s.matchAll(/(?:_+\s?\/\s?){2}_+|(?:_+\s+){4,}_*|_{4,}|\.{8,}|…{3,}/g)) {
        const before = clean(w.s.slice(from, run.index)); from = run.index + run[0].length;
        add('riga', w.x + width(w.s.slice(0, run.index)) * unit, w.y, width(run[0]) * unit, w.h, before ? { label: before.slice(-90) } : {});
      }
    }
    // Una linea è da scrivere se sopra è vuota e a sinistra, sulla stessa riga, c'è un'etichetta
    for (const l of lines) {
      const over = words.some((w) => /[\p{L}\d]/u.test(w.s) && w.y > l.y - 2 && w.y < l.y + 7 && w.x + w.w > l.x + 3 && w.x < l.x + l.w - 3);
      if (!over && words.some((w) => Math.abs(w.y - l.y) < 5 && w.x + w.w <= l.x + 4 && l.x - w.x - w.w < 25)) add('riga', l.x, l.y, l.w, 10);
    }
    for (const b of boxes) if (b.wide && !words.some((w) => w.x + w.w > b.x && w.x < b.x + b.w && w.y > b.y && w.y < b.y + b.h)) add('riquadro', b.x, b.y, b.w, b.h);

    // Doppioni: il disegno sotto un campo compilabile, o lo stesso disegno fatto due volte
    const kept = [];
    points.forEach((p, i) => {
      const over = (q) => p.x < q.x + q.w - 1 && p.x + p.w > q.x + 1 && p.y < q.y + q.h + 2 && p.y + p.h > q.y - 2;
      if (i < widgets || !kept.some((q) => over(q) && (q.field || q.kind === p.kind || q.kind === 'pettine'))) kept.push(p);
    });
    for (const p of kept) {
      const mid = p.y + (p.kind === 'riga' ? 0 : p.h / 2 - 3);
      const text = (list) => clean(list.map((w) => w.s).join(' '));
      const near = words.filter((w) => Math.abs(w.y - mid) < 6 && !/^[_.…\s]+$/.test(w.s));
      const right = near.filter((w) => w.x >= p.x + (BOX.test(w.s) ? -4 : p.w - 2) && w.x < p.x + p.w + 170).sort((a, b) => a.x - b.x);
      const left = near.filter((w) => w.x + w.w <= p.x + 4 && w.x + w.w > p.x - 150 || (w.x < p.x && w.x + w.w > p.x && p.kind === 'riga')).sort((a, b) => a.x - b.x);
      const above = words.filter((w) => w.y > p.y + p.h - 2 && w.y < p.y + p.h + 13 && w.x + w.w > p.x && w.x < p.x + Math.max(p.w, 60)).sort((a, b) => a.x - b.x);
      const label = p.label ?? (p.kind === 'casella' ? text(right).split(BOX_CUT).find((t) => t.trim())?.trim() || text(left) : text(left).slice(-70) || text(above) || text(right)).slice(0, 90);
      const section = rows.filter((r) => r.y > p.y + p.h && r.y < p.y + p.h + 90).reverse().map((r) => clean(r.words.map((w) => w.s).join(' '))).join(' ');
      // Un sì/no da solo prende l'argomento dal testo che lo precede
      const area = areaOf(p.field?.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' '), label);
      out.points.push({ ...p, label, area: area === 'Altro' ? areaOf(section.slice(0, 260)) : area });
    }
    page.cleanup();
  }
  await task.destroy();
  return out;
}

// ---------------------------------------------------------------------------------------------- che cosa scrive Wattly

/** Dati del cliente letti da una fonte: le funzioni si provano con valori diversi e si guarda che cosa chiedono. */
function keysOf(source) {
  if (typeof source !== 'function') return source === undefined ? [] : [String(source)];
  const keys = new Set();
  for (const value of [undefined, '', true, 'PROVA', 'SI', '2']) {
    try { source(new Proxy({}, { get: (_, k) => { if (typeof k === 'string') keys.add(k); return value; }, has: () => true })); } catch { /* il valore di prova non va bene per questa funzione */ }
  }
  return [...keys];
}

async function templatesOf(data) {
  // I moduli importano parti di Wattly che aprono un archivio: gliene diamo uno vuoto, così quello vero non si tocca
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_inventario_'));
  process.env.APP_DATA_DIR = empty;
  const api = path.join(import.meta.dirname, '..', 'server', 'dist', 'server', 'src', 'plugins', 'api.js');
  if (!fs.existsSync(api)) throw new Error('Server non compilato: prima `npm run build:server`');
  globalThis[Symbol.for('wattly.modules')] = { ...(await import(pathToFileURL(api).href)) };
  const found = [];
  const dir = path.join(data, 'moduli');
  for (const id of fs.readdirSync(dir)) {
    const index = path.join(dir, id, 'index.js');
    if (id === 'node_modules' || !fs.existsSync(index)) continue;
    const { version } = JSON.parse(fs.readFileSync(path.join(dir, id, 'modulo.json'), 'utf8'));
    for (const t of (await import(pathToFileURL(index).href)).default?.pdaTemplates ?? []) found.push({ module: `${id} ${version}`, t });
  }
  return { found, empty };
}

/** Punti del PDF riempiti dal modello e campi del modello che non cadono su nessun punto riconosciuto. */
function coverage(t, points) {
  const written = points.map(() => new Set());
  const loose = [];
  for (const f of t.fields) {
    const keys = keysOf(f.kind === 'acroCheck' || f.kind === 'mark' ? f.when : f.value);
    let hit = false;
    if (f.name) points.forEach((p, i) => { if (p.field === f.name && (!f.option || !p.option || p.option === f.option)) { hit = true; keys.forEach((k) => written[i].add(k)); } });
    else {
      const pages = [f.page, ...(t.pageCopies?.[f.page] ?? [])];
      for (const page of pages) {
        for (const dx of [0, ...(t.pageOffsetsX?.[page] ?? [])]) {
          let best = -1; let far = 9;
          points.forEach((p, i) => {
            if (p.page !== page) return;
            const x = f.x + dx + (f.kind === 'mark' ? 3 : 2);
            const y = f.y + 3;
            const d = Math.max(p.x - x, x - p.x - p.w, 0) + Math.max(p.y - y, y - p.y - p.h, 0);
            if (d < far) { far = d; best = i; }
          });
          if (best >= 0) { hit = true; keys.forEach((k) => written[best].add(k)); }
        }
      }
    }
    if (!hit) loose.push({ page: f.page ?? null, name: f.name ?? null, x: f.x, y: f.y, keys, area: keysArea(keys) });
  }
  return { written: written.map((s) => [...s]), loose };
}

// ---------------------------------------------------------------------------------------------- confronto

const versionless = (s) => s.toLowerCase().replace(/\d{1,4}[-_.]\d{1,2}[-_.]\d{2,4}|\d{6,8}|v\s?\d+(\.\d+)?/g, '#').replace(/[\s_-]+/g, ' ').trim();
const pointKey = (p) => `${p.kind}${p.cells ? ` da ${p.cells}` : ''} «${p.field ?? (p.label || 'senza etichetta')}»${p.field && p.label ? ` accanto a «${p.label.slice(0, 60)}»` : ''}${p.option ? ` = ${p.option}` : ''} (${p.area})`;
const count = (list) => { const m = new Map(); for (const k of list) m.set(k, (m.get(k) ?? 0) + 1); return m; };
function changes(before, after) {
  const [a, b] = [count(before), count(after)];
  const diff = (x, y) => [...x].flatMap(([k, n]) => (n > (y.get(k) ?? 0) ? [`${k}${n - (y.get(k) ?? 0) > 1 ? ` ×${n - (y.get(k) ?? 0)}` : ''}`] : []));
  return { added: diff(b, a), removed: diff(a, b) };
}

function compare(old, now) {
  const out = [`# Che cosa è cambiato\n`, `Da ${old.date} a ${now.date}.\n`];
  const left = new Map(old.documents.map((d) => [d.path, d]));
  const added = []; const changed = [];
  for (const d of now.documents) { const o = left.get(d.path); if (!o) added.push(d); else { left.delete(d.path); if (o.sha !== d.sha) changed.push([o, d]); } }
  for (const d of added.slice()) {
    const o = [...left.values()].find((x) => x.supplier === d.supplier && (x.sha === d.sha || (x.category === d.category && versionless(x.name) === versionless(d.name))));
    if (o) { left.delete(o.path); added.splice(added.indexOf(d), 1); changed.push([o, d]); }
  }
  const list = (title, docs) => { out.push(`## ${title}: ${docs.length}\n`); for (const d of docs) out.push(`- ${d.category} · ${d.path}`); out.push(''); };
  list('Documenti nuovi', added);
  list('Documenti tolti', [...left.values()]);
  out.push(`## Documenti cambiati: ${changed.length}\n`);
  for (const [o, d] of changed) {
    out.push(`### ${d.path}\n`);
    if (o.path !== d.path) out.push(`Prima: ${o.path}${o.sha === d.sha ? ' (stesso contenuto)' : ''}\n`);
    if (o.sha === d.sha || !d.points || !o.points) continue;
    if (o.pages !== d.pages) out.push(`- Pagine: ${o.pages} → ${d.pages}`);
    const all = (x) => [...x.points, ...(x.byHand ?? [])].map(pointKey);
    const p = changes(all(o), all(d));
    for (const x of p.added) out.push(`- **Nuovo punto da scrivere:** ${x}`);
    for (const x of p.removed) out.push(`- **Punto tolto:** ${x}`);
    // Punti con la stessa descrizione si abbinano nell'ordine in cui compaiono
    const pos = Map.groupBy(o.points, pointKey);
    const moved = d.points.filter((x) => { const y = pos.get(pointKey(x))?.shift(); return y && (y.page !== x.page || Math.abs(y.x - x.x) > 1.5 || Math.abs(y.y - x.y) > 1.5); }).length;
    if (moved) out.push(`- Punti spostati: ${moved} (ricontrollare le coordinate)`);
    const pick = (doc) => doc.lines.map((l) => l.replace(/^\d+\| /, '')).filter((l) => d.category !== 'CTE' || MONEY.test(l));
    const t = changes(pick(o), pick(d));
    for (const x of t.removed.slice(0, 40)) out.push(`- Testo tolto: ${x.slice(0, 220)}`);
    for (const x of t.added.slice(0, 40)) out.push(`- Testo nuovo: ${x.slice(0, 220)}`);
    if (Math.max(t.added.length, t.removed.length) > 40) out.push(`- … altre righe cambiate: ${t.added.length} nuove, ${t.removed.length} tolte in tutto`);
    out.push('');
  }
  out.push('## Che cosa scrive Wattly\n');
  let same = true;
  const was = new Map(old.templates.map((t) => [t.id, t]));
  for (const t of now.templates) {
    const o = was.get(t.id); was.delete(t.id);
    if (!o) { same = false; out.push(`- ${t.id}: modello nuovo`); continue; }
    const c = changes(o.areas.map((a) => `${a.area}: ${a.written} su ${a.offered}`), t.areas.map((a) => `${a.area}: ${a.written} su ${a.offered}`));
    if (c.added.length || c.removed.length) { same = false; out.push(`- ${t.id}: prima ${c.removed.join('; ') || '-'} → ora ${c.added.join('; ') || '-'}`); }
  }
  for (const id of was.keys()) { same = false; out.push(`- ${id}: modello tolto`); }
  if (same) out.push('Nessuna differenza.');
  return `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------------------------------------- sintesi

const cell = (s) => String(s).replaceAll('|', '/');
const sum = (points) => { const m = count(points.map((p) => `${p.kind}${p.cells ? ` da ${p.cells}` : ''}`)); return [...m].map(([k, n]) => `${n} ${k}`).join(', '); };

function summary(inv) {
  const out = [`# Inventario di PDA e CTE — ${inv.date}\n`, `${inv.documents.length} documenti, ${inv.templates.length} modelli PDA compilati da Wattly.\n`,
    'Riconoscimento automatico: i conteggi servono per confrontare i mesi, il dettaglio va guardato sul PDF. Le pagine fatte di sola immagine non si leggono da sole.\n',
    '## Confronto tra i modelli\n', 'Ogni cella: punti riempiti da Wattly / punti offerti dal modulo. Trattino: il modulo non ne ha.\n'];
  const areas = [...AREAS.map(([n]) => n), 'Altro'].filter((a) => inv.templates.some((t) => t.areas.some((x) => x.area === a)));
  out.push(`| Modello | ${areas.join(' | ')} |`, `|---|${areas.map(() => '---').join('|')}|`);
  for (const t of inv.templates) out.push(`| ${t.id}${t.scans.length ? ' (*)' : ''} | ${areas.map((a) => { const x = t.areas.find((y) => y.area === a); return x ? `${x.written}/${x.offered}` : '-'; }).join(' | ')} |`);
  out.push('\n(*) Ha pagine fatte di sola immagine: lì i punti sono quelli misurati nel modello più quelli letti a vista (`a-vista.json`).\n', '## Dettaglio dei modelli\n');
  for (const t of inv.templates) {
    out.push(`### ${t.id} — ${t.supplier}, ${t.label}\n`, `File: ${t.file}, ${t.pages} pagine${t.scans.length ? `, solo immagine: ${t.scans.join(', ')}` : ''}.\n`, '| Argomento | Offerti dal modulo | Riempiti da Wattly con | Restano a mano |', '|---|---|---|---|');
    for (const a of t.areas) out.push(`| ${a.area} | ${cell(a.kinds)} | ${cell(a.keys.join(', ') || '-')} | ${cell(a.free.slice(0, 12).join('; ') || '-')}${a.free.length > 12 ? ` … (${a.free.length} in tutto)` : ''} |`);
    out.push('');
  }
  out.push('## CTE\n');
  for (const s of new Set(inv.documents.map((d) => d.supplier))) {
    const list = inv.documents.filter((d) => d.supplier === s && d.category === 'CTE');
    if (!list.length) continue;
    out.push(`### ${s}: ${list.length}\n`, '| CTE | Pagine | Scadenza | Si può scrivere | Righe economiche |', '|---|---|---|---|---|');
    for (const d of list) out.push(`| ${cell(d.path.split(/[\\/]/).slice(1).join('/'))} | ${d.pages ?? '-'}${d.scans?.length ? ' (immagine)' : ''} | ${d.expiry ?? '-'} | ${cell(sum([...(d.points ?? []), ...(d.byHand ?? [])]) || 'niente')} | ${d.lines?.filter((l) => MONEY.test(l)).length ?? '-'} |`);
    out.push('');
  }
  out.push('## Altri documenti con punti da scrivere\n', '| Documento | Categoria | Si può scrivere | Argomenti |', '|---|---|---|---|');
  for (const d of inv.documents) if (d.category !== 'CTE' && d.points?.length) out.push(`| ${cell(d.path)} | ${d.category} | ${cell(sum(d.points))} | ${[...new Set(d.points.map((p) => p.area))].join(', ')} |`);
  const unread = inv.documents.filter((d) => d.scans?.length && !d.seen && ['PDA', 'CTE'].includes(d.category));
  if (unread.length) out.push('\n## PDA e CTE con pagine da leggere a vista\n', ...unread.map((d) => `- ${d.path}: pagine ${d.scans.join(', ')} di ${d.pages}`));
  const errors = inv.documents.filter((d) => d.error);
  if (errors.length) out.push('\n## Non letti\n', ...errors.map((d) => `- ${d.path}: ${d.error}`));
  return `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------------------------------------- avvio

async function main() {
  const [data, outDir, previous] = process.argv.slice(2);
  if (!data || !outDir) throw new Error('Uso: node scripts/inventario-moduli.mjs <cartella dati> <cartella di uscita> [inventario.json precedente]');
  // Si legge prima di scrivere: il precedente può stare nella stessa cartella
  const old = previous ? JSON.parse(fs.readFileSync(previous, 'utf8')) : null;
  const db = new DatabaseSync(path.join(data, 'wattly.db'), { readOnly: true });
  const items = db.prepare('SELECT supplier_label AS supplier, category, file_name AS name, local_path AS path, expiry_date AS expiry FROM modulistica_items WHERE is_local = 1 AND local_path IS NOT NULL AND removed_at IS NULL ORDER BY supplier_label, category, local_path').all();
  db.close();
  const { found, empty } = await templatesOf(data);
  const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const files = new Map();
  const documents = items.map((d) => {
    const file = path.join(data, 'modulistica', d.path);
    if (!fs.existsSync(file)) return { ...d, error: 'file mancante' };
    const doc = { ...d, sha: sha(file) };
    if (/\.pdf$/i.test(file)) files.set(doc.sha, file);
    return doc;
  });
  const templates = found.map(({ module, t }) => { const file = path.join(data, 'templates', 'pda', t.file); const s = fs.existsSync(file) ? sha(file) : null; if (s) files.set(s, file); return { module, t, sha: s }; });

  // Lo stesso PDF si analizza una volta sola, i più grandi per primi
  const queue = [...files].sort((a, b) => fs.statSync(b[1]).size - fs.statSync(a[1]).size);
  const results = new Map();
  const { promise, resolve } = Promise.withResolvers();
  const workers = Math.max(1, Math.min(6, os.availableParallelism() - 2, queue.length));
  let open = workers;
  for (let i = 0; i < workers; i++) {
    const w = new Worker(fileURLToPath(import.meta.url));
    let current;
    const next = () => { current = queue.shift(); if (current) w.postMessage(current[1]); else { void w.terminate(); if (!--open) resolve(); } };
    w.on('message', (r) => { results.set(current[0], r); next(); });
    w.on('error', (e) => { results.set(current[0], { error: e.message }); if (!--open) resolve(); });
    next();
  }
  await promise;

  // Pagine di sola immagine lette da una persona: { sha: { free: [[pagina, argomento, 'che cosa si può scrivere']], lines: ['testo'] } }. Vale finché il PDF non cambia
  const seenFile = path.join(outDir, '..', 'a-vista.json');
  const seen = fs.existsSync(seenFile) ? JSON.parse(fs.readFileSync(seenFile, 'utf8')) : {};
  for (const [s, r] of results) {
    if (!r.points || !seen[s]) continue;
    r.seen = true;
    r.lines.push(...(seen[s].lines ?? []).map((l) => `0| ${l}`));
    r.byHand = (seen[s].free ?? []).map(([page, area, label]) => ({ kind: 'letto a vista', page, area, label }));
  }

  const inv = { date: new Date().toISOString().slice(0, 10), documents: documents.map((d) => ({ ...d, ...results.get(d.sha) })), templates: [] };
  for (const { module, t, sha: s } of templates) {
    const pdf = results.get(s);
    if (!pdf?.points) { console.log(`ATTENZIONE ${t.id}: PDF non letto`); continue; }
    const { written, loose } = coverage(t, pdf.points);
    const areas = [...AREAS.map(([n]) => n), 'Altro'].flatMap((area) => {
      // Se Wattly ci scrive, l'argomento viene dal dato: sotto una correzione del PDF può restare un'etichetta vecchia
      const mine = pdf.points.map((p, i) => ({ p, keys: written[i] })).filter(({ p, keys }) => { const known = keys.length ? keysArea(keys) : 'Altro'; return (known === 'Altro' ? p.area : known) === area; });
      const extra = loose.filter((l) => l.area === area);
      const hand = (pdf.byHand ?? []).filter((p) => p.area === area);
      if (!mine.length && !extra.length && !hand.length) return [];
      return [{ area, offered: mine.length + extra.length + hand.length, written: mine.filter((x) => x.keys.length).length + extra.length, kinds: [sum(mine.map((x) => x.p)), extra.length ? `${extra.length} misurati a mano` : '', hand.length ? `${hand.length} letti a vista` : ''].filter(Boolean).join(', '),
        keys: [...new Set([...mine.flatMap((x) => x.keys), ...extra.flatMap((l) => l.keys)])], free: [...mine.filter((x) => !x.keys.length).map((x) => x.p), ...hand].map((p) => `p${p.page} ${p.label || p.field || p.kind}`) }];
    });
    inv.templates.push({ id: t.id, supplier: t.supplierLabel, label: t.label, module, file: t.file, sha: s, pages: pdf.pages, scans: pdf.scans, seen: pdf.seen, areas, loose, notes: t.notes ?? [] });
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'inventario.json'), JSON.stringify(inv));
  fs.writeFileSync(path.join(outDir, 'SINTESI.md'), summary(inv));
  if (old) fs.writeFileSync(path.join(outDir, 'DIFFERENZE.md'), compare(old, inv));
  console.log(`${inv.documents.length} documenti (${files.size} PDF diversi), ${inv.templates.length} modelli, ${inv.documents.filter((d) => d.error).length} non letti: ${path.resolve(outDir)}`);
  // I moduli possono lasciare aperto l'archivio vuoto: si cancella dopo l'uscita dal processo, se Windows lo permette
  process.on('exit', () => { try { fs.rmSync(empty, { recursive: true, force: true }); } catch { /* resta nella cartella temporanea */ } });
}

if (isMainThread) await main();
else parentPort.on('message', async (file) => { try { parentPort.postMessage(await analyse(file)); } catch (e) { parentPort.postMessage({ error: e.message }); } });
