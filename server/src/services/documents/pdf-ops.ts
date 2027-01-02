/**
 * Operazioni PDF lato server basate su pdf-lib:
 * - applicazione di modifiche ai campi AcroForm e annotazioni testo/spunte su PDF piatti;
 * - precompilazione euristica generica di CTE/PDF con campi AcroForm riconoscibili;
 * - unione (merge) di PDF e immagini in un unico PDF ordinato con selezione/rimozione pagine;
 * - copia fisica sicura di un file di modulistica negli allegati storici del cliente/pratica.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  type PDFFont,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  degrees,
  rgb
} from 'pdf-lib';
import { db, MODULISTICA_DIR, sqlite, UPLOADS_DIR } from '../../db/connection.js';
import { mediaFiles, timelineEvents } from '../../db/schema.js';
import { HttpError } from '../../middleware/auth.js';
import { fileInside, rowOrDrop, safeBase } from '../files/stored-files.js';
import { heicPreview } from '../files/heic-preview.js';
import { localDayOf } from '../../../../shared/src/local-day.js';
import { quarter, rotatePointPct, unrotatePointPct } from '../../../../shared/src/pdf-rotation.js';
import { supplyAddressParts } from '../clients/address.js';
import { sanitizeForFont } from '../../pda/pda-engine.js';

export interface PdfAnnotation {
  id?: string;
  pageIndex: number;
  xPct: number; // 0..1 dal bordo sinistro
  yPct: number; // 0..1 dal bordo superiore
  wPct?: number; // larghezza riquadro (usata per 'cover')
  hPct?: number; // altezza riquadro (usata per 'cover')
  rotation?: number; // di quanto era girata la vista quando è stata messa: larghezza e testo sono nel verso di quella
  text: string;
  fontSize?: number;
  kind?: 'text' | 'check' | 'date' | 'cover';
  color?: string;
}

export interface PdfEditsPayload {
  fields?: Record<string, string | boolean>;
  annotations?: PdfAnnotation[];
  flatten?: boolean;
}

/**
 * PDF da modificare o da unire. pdf-lib non decifra: di un file protetto, anche se si apre senza password, l'unione darebbe pagine bianche e il
 * salvataggio un documento che non si apre più. Si rifiuta dicendolo.
 */
async function loadForChange(bytes: Uint8Array, name?: string): Promise<PDFDocument> {
  const which = name ? `Il PDF «${name}»` : 'Il PDF';
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch {
    throw new HttpError(400, `${which} non si legge: può essere danneggiato.`);
  }
  if (doc.isEncrypted) throw new HttpError(400, `${which} è protetto e non si può modificare né unire: aprilo, stampalo in un nuovo PDF e usa quello.`);
  return doc;
}

/** Testo che il carattere del PDF sa scrivere, con i suoi a capo: una «č» o un'emoji farebbero fallire tutto il salvataggio. */
const writable = (text: string, font: PDFFont): string => text.split(/\r\n|\r|\n/).map((line) => sanitizeForFont(line.replace(/\t/g, ' '), font)).join('\n');

/** Applica valori AcroForm e annotazioni libere (testo/spunta/data) a un PDF esistente. */
export async function applyPdfEdits(pdfBytes: Uint8Array, edits: PdfEditsPayload): Promise<Uint8Array> {
  const doc = await loadForChange(pdfBytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);

  let appearances = true;
  if (edits.fields && Object.keys(edits.fields).length > 0) {
    const form = doc.getForm();
    for (const [name, rawVal] of Object.entries(edits.fields)) {
      let field: ReturnType<typeof form.getFieldMaybe>;
      try {
        field = form.getFieldMaybe(name);
      } catch {
        continue;
      }
      if (!field) continue;
      try {
        if (field instanceof PDFTextField) {
          field.setText(rawVal == null || rawVal === false ? '' : writable(String(rawVal === true ? 'X' : rawVal), font));
        } else if (field instanceof PDFCheckBox) {
          const checked = rawVal === true || rawVal === 'true' || rawVal === 'Yes' || rawVal === 'On' || rawVal === 'X' || rawVal === '1';
          if (checked) field.check();
          else field.uncheck();
        } else if (field instanceof PDFDropdown) {
          const strVal = String(rawVal ?? '');
          if (strVal && field.getOptions().includes(strVal)) field.select(strVal);
          else if (!strVal) field.clear();
        } else if (field instanceof PDFRadioGroup) {
          const strVal = String(rawVal ?? '');
          if (strVal && field.getOptions().includes(strVal)) field.select(strVal);
        }
      } catch {
        // Campo non modificabile o valore incompatibile: si continua sugli altri campi
      }
    }
    try {
      form.updateFieldAppearances(font);
    } catch {
      // Alcuni PDF esterni hanno font/apparenze parziali: il salvataggio non deve riprovarci, fallirebbe
      appearances = false;
    }
  }

  const pages = doc.getPages();
  for (const ann of edits.annotations || []) {
    const page = pages[ann.pageIndex];
    if (!page) continue;
    const text = writable(String(ann.text ?? '').trim(), font);
    if (!text && ann.kind !== 'check' && ann.kind !== 'cover') continue;
    // Si scrive nel verso in cui si vedeva: quello della pagina (le scansioni possono averne uno) più quello della vista
    const turned = Math.round((Number(ann.rotation) || 0) / 90) * 90;
    const turn = quarter(page.getRotation().angle + turned);
    const sheet = page.getSize();
    const [width, height] = turn % 180 === 0 ? [sheet.width, sheet.height] : [sheet.height, sheet.width];
    const seen = rotatePointPct(Number(ann.xPct) || 0, Number(ann.yPct) || 0, turned);
    const xPct = Math.max(0, Math.min(0.98, seen.xPct));
    const yPct = Math.max(0, Math.min(0.98, seen.yPct));
    /** Dal punto come si vede a quello del foglio, in punti e dal basso. */
    const at = (px: number, py: number) => {
      const p = unrotatePointPct(px / width, 1 - py / height, turn);
      return { x: p.xPct * sheet.width, y: (1 - p.yPct) * sheet.height, rotate: degrees(turn) };
    };
    const size = Math.max(6, Math.min(36, Number(ann.fontSize) || (ann.kind === 'check' ? 14 : 10)));
    const x = xPct * width;
    if (ann.kind === 'cover') {
      const boxW = Math.max(24, Math.min(width - x, (Number(ann.wPct) || 0.2) * width));
      const boxH = Math.max(size + 6, Math.min(height, (Number(ann.hPct) || 0.028) * height));
      const topY = height - yPct * height;
      const rectY = Math.max(0, topY - boxH);
      page.drawRectangle({
        ...at(x, rectY),
        width: boxW,
        height: boxH,
        color: rgb(1, 1, 1)
      });
      if (text) {
        page.drawText(text, {
          ...at(x + 2, Math.max(2, rectY + (boxH - size) / 2 + 1)),
          size,
          font,
          color: rgb(0.07, 0.09, 0.12)
        });
      }
      continue;
    }
    const y = height - yPct * height - size;
    const drawText = ann.kind === 'check' ? 'X' : text;
    page.drawText(drawText, {
      ...at(x, Math.max(4, y)),
      size,
      font: ann.kind === 'check' ? boldFont : font,
      color: ann.color === 'blue' ? rgb(0.08, 0.25, 0.65) : rgb(0.07, 0.09, 0.12)
    });
  }

  if (edits.flatten) {
    try {
      doc.getForm().flatten();
    } catch {
      // PDF senza form o non appiattibile
    }
  }

  return doc.save({ updateFieldAppearances: appearances });
}

/** Riconoscimento euristico di nomi campi AcroForm comuni per precompilare CTE generiche. */
export async function autoPrefillGenericPdf(
  pdfBytes: Uint8Array,
  clientId: number,
  supplyPointId?: number | null
): Promise<{ bytes: Uint8Array; filledCount: number }> {
  const client = sqlite.prepare('SELECT * FROM clients WHERE id = ?').get(clientId) as Record<string, any> | undefined;
  if (!client) return { bytes: pdfBytes, filledCount: 0 };
  const sp = supplyPointId
    ? (sqlite.prepare('SELECT * FROM supply_points WHERE id = ? AND client_id = ?').get(supplyPointId, clientId) as Record<string, any> | undefined)
    : (sqlite.prepare('SELECT * FROM supply_points WHERE client_id = ? ORDER BY id ASC LIMIT 1').get(clientId) as Record<string, any> | undefined);

  const today = localDayOf(new Date().toISOString());
  const fullName = String(client.display_name || `${client.cognome || ''} ${client.nome || ''}`).trim();
  const isPriv = client.client_type === 'PRIVATE';
  const addr = [client.residenza_via, client.residenza_civ].filter(Boolean).join(' ');
  const fullAddr = [addr, client.residenza_cap, client.residenza_comune, client.residenza_prov].filter(Boolean).join(', ');
  // Dove arriva la fornitura: non sempre è la residenza o la sede
  const main = { via: client.residenza_via, civico: client.residenza_civ, cap: client.residenza_cap, comune: client.residenza_comune, provincia: client.residenza_prov };
  const supply = sp
    ? supplyAddressParts({ sameAsMain: sp.indirizzo_uguale_principale, via: sp.via, civico: sp.civico, cap: sp.cap, comune: sp.comune, provincia: sp.provincia }, main)
    : main;
  const spAddr = [supply.via, supply.civico].filter(Boolean).join(' ');

  const fmtIt = (v: unknown): string => {
    const s = String(v ?? '').trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
  };
  const docNum = isPriv ? client.doc_numero : (client.rapp_doc_numero || client.doc_numero);
  const docEmesso = isPriv ? client.doc_emesso_da : (client.rapp_doc_emesso_da || client.doc_emesso_da);
  const docRil = fmtIt(isPriv ? client.doc_rilascio : (client.rapp_doc_rilascio || client.doc_rilascio));
  const docScad = fmtIt(isPriv ? client.doc_scadenza : (client.rapp_doc_scadenza || client.doc_scadenza));

  const matchValue = (rawName: string): string | null => {
    const n = rawName.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!n) return null;
    const wholeName = isPriv ? fullName : String(client.ragione_sociale || fullName);
    // «telefono_cliente» chiede il telefono, non il nome: «cliente» e «intestatario» valgono il nome solo senza un altro dato accanto
    const otherDatum = /(cf|codice|numero|piva|partitaiva|iban|cognome|nome|mail|pec|telefono|cellulare|^tel|sdi|indirizzo|^via|residenza|^cap|cap$|comune|citta|prov|data|luogo|doc|pod|pdr)/;
    if (/ragionesociale|denominazione/.test(n) || (/intestatario|cliente/.test(n) && !otherDatum.test(n))) return wholeName;
    if (/cognomee?nome|nomee?cognome/.test(n)) return isPriv ? fullName : [client.rapp_cognome, client.rapp_nome].filter(Boolean).join(' ');
    if (/cognome/.test(n)) return String(isPriv ? client.cognome || '' : client.rapp_cognome || '');
    if (/^nome$|nomecliente|nomeintestatario/.test(n)) return String(isPriv ? client.nome || '' : client.rapp_nome || '');
    if (/nascit/.test(n)) {
      const born = (k: string) => String(client[isPriv ? k : `rapp_${k}`] || '');
      if (/prov/.test(n)) return born('birth_prov');
      if (/data/.test(n)) return fmtIt(born('birth_date'));
      return /comune|luogo|citta/.test(n) ? born('birth_place') : null;
    }
    if (/(partitaiva|piva)/.test(n)) return String(client.partita_iva || '');
    if (!isPriv && /(codicefiscale|^cf).*(rappr|legale|titolare)/.test(n)) return String(client.rapp_cf || '');
    if (/(codicefiscale|^cf$|cfcliente|cfintestatario)/.test(n)) return String(isPriv ? client.codice_fiscale || '' : client.cf_azienda || client.rapp_cf || '');
    if (/(scad.*doc|doc.*scad|valid.*doc|datascadenza)/.test(n)) return docScad;
    if (/(rilasc.*doc|doc.*rilasc|datarilascio|dataemissione|emessoil)/.test(n)) return docRil;
    if (/(emessoda|rilasciatoda|enteemittente)/.test(n)) return String(docEmesso || '');
    if (/(numerodoc|ndoc|docnumero|docidentita|numdoc)/.test(n)) return String(docNum || '');
    if (/\bpod\b|codicepod|podcode/.test(n)) return sp?.commodity === 'LUCE' ? String(sp.code || '') : '';
    if (/\bpdr\b|codicepdr|pdrcode/.test(n)) return sp?.commodity === 'GAS' ? String(sp.code || '') : '';
    if (/iban/.test(n)) return String(client.iban || '');
    // Non «specifica»
    if (/(?<!s)pec/.test(n)) return String(client.pec || '');
    if (/mail/.test(n)) return String(client.email || client.email_amm || '');
    if (/(cellulare|telefono|tel\b)/.test(n)) return String(client.cellulare || client.rapp_cellulare || client.telefono_fisso || '');
    if (/sdi|codicedestinatario/.test(n)) return String(client.sdi || '');
    if (/indirizzo(di)?fornitura|via(di)?fornitura/.test(n)) return spAddr;
    if (/fornitura/.test(n)) {
      if (n.startsWith('cap')) return String(supply.cap || '');
      if (/comune|citta/.test(n)) return String(supply.comune || '');
      if (/^prov|provincia/.test(n)) return String(supply.provincia || '');
    }
    if (/indirizzo|^via$/.test(n)) return fullAddr || addr;
    if (/^cap|cap$/.test(n) && !/capitale/.test(n)) return String(client.residenza_cap || '');
    if (/comune|citta(?!din)/.test(n)) return String(client.residenza_comune || '');
    // Non «provvigione» o «provenienza»
    if (/^prov(?!v|en)|provincia/.test(n)) return String(client.residenza_prov || '');
    if (/^data$|datafirma|datacomp/.test(n)) return today.split('-').reverse().join('/');
    return null;
  };

  const matchBool = (rawName: string): boolean | null => {
    const n = rawName.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!n) return null;
    const isWeb = (client.bolletta_modalita || 'WEB') === 'WEB';
    const isSdd = client.modalita_pagamento !== 'BOLLETTINO' && Boolean(String(client.iban || '').trim());
    const docTipo = String(isPriv ? client.doc_tipo || '' : client.rapp_doc_tipo || '').toUpperCase();
    const sesso = String(isPriv ? client.sesso || '' : client.rapp_sesso || '').toUpperCase();
    const negate = /non|no$/.test(n) && !/bollettino/.test(n);
    if (/bolletta(web|digitale|online|elettronica)|invioweb|fatturadigitale/.test(n)) return negate ? !isWeb : isWeb;
    if (/bollettacartacea|invioposta|postaordinaria/.test(n)) return !isWeb;
    if (/sdd|addebito(diretto|ricorrente|cc)|rid\b|sepa/.test(n)) return isSdd;
    if (/bollettino/.test(n)) return client.modalita_pagamento === 'BOLLETTINO';
    if (/marketing|promozion/.test(n)) return negate ? !client.consenso_marketing : Boolean(client.consenso_marketing);
    if (/profilaz/.test(n)) return negate ? !client.consenso_profilazione : Boolean(client.consenso_profilazione);
    if (/terzi/.test(n)) return negate ? !client.consenso_terzi : Boolean(client.consenso_terzi);
    if (/ripensamento|esecuzioneanticipata/.test(n)) return negate ? !client.rinuncia_ripensamento : Boolean(client.rinuncia_ripensamento);
    if (/penale|oner.*recess|recess.*oner/.test(n)) return false;
    if (/nonresidente/.test(n)) return sp?.tipologia_cliente === 'non_res';
    if (/residente/.test(n)) return sp?.tipologia_cliente === 'dom_res';
    if (/^luce$|fornituraluce|energiaelettrica/.test(n)) return sp?.commodity === 'LUCE';
    if (/^gas$|fornituragas|gasnaturale/.test(n)) return sp?.commodity === 'GAS';
    if (/sessom|checkmale|^maschio$/.test(n)) return sesso === 'M';
    if (/sessof|checkfemale|^femmina$/.test(n)) return sesso === 'F';
    if (/cartadidentita|docci\b/.test(n)) return docTipo === 'CI';
    if (/patente/.test(n)) return docTipo === 'PATENTE';
    if (/passaporto/.test(n)) return docTipo === 'PASSAPORTO';
    return null;
  };

  let doc: PDFDocument;
  try {
    doc = await loadForChange(pdfBytes);
  } catch {
    return { bytes: pdfBytes, filledCount: 0 }; // protetto o illeggibile: si allega com'è
  }
  let form;
  try {
    form = doc.getForm();
  } catch {
    return { bytes: pdfBytes, filledCount: 0 };
  }
  const fields = form.getFields();
  if (fields.length === 0) return { bytes: pdfBytes, filledCount: 0 };

  const font = await doc.embedFont(StandardFonts.Helvetica);
  let filledCount = 0;
  for (const field of fields) {
    if (field instanceof PDFCheckBox) {
      const bVal = matchBool(field.getName());
      if (bVal === true) {
        try { field.check(); filledCount++; } catch { /* campo non modificabile */ }
      }
      continue;
    }
    if (field instanceof PDFRadioGroup) {
      const name = field.getName();
      const opts = field.getOptions();
      const pickOpt = (rx: RegExp) => opts.find((o) => rx.test(o.toLowerCase()));
      const n = name.toLowerCase();
      let chosen: string | undefined;
      if (/marketing|promozion/.test(n)) chosen = pickOpt(client.consenso_marketing ? /^s[iì]$/i : /^no$/i);
      else if (/profilaz|ricerche/.test(n)) chosen = pickOpt(client.consenso_profilazione ? /^s[iì]$/i : /^no$/i);
      else if (/terzi/.test(n)) chosen = pickOpt(client.consenso_terzi ? /^s[iì]$/i : /^no$/i);
      else if (/fattur|invio/.test(n)) chosen = pickOpt((client.bolletta_modalita || 'WEB') === 'WEB' ? /(web|mail|digital|online|elettron)/i : /(posta|cartac)/i);
      else if (/pagament/.test(n)) chosen = pickOpt(client.modalita_pagamento === 'BOLLETTINO' ? /bollettino/i : /(sdd|addebito|rid|cc)/i);
      if (chosen) {
        try { field.select(chosen); filledCount++; } catch { /* opzione non valida */ }
      }
      continue;
    }
    if (!(field instanceof PDFTextField)) continue;
    const current = field.getText();
    if (current && current.trim()) continue;
    const val = matchValue(field.getName());
    if (val && val.trim()) {
      try {
        field.setText(writable(val.trim(), font));
        filledCount++;
      } catch {
        // Ignora campi incompatibili
      }
    }
  }
  if (filledCount === 0) return { bytes: pdfBytes, filledCount: 0 };
  let appearances = true;
  try {
    form.updateFieldAppearances(font);
  } catch {
    appearances = false; // non bloccante: il salvataggio non deve riprovarci
  }
  return { bytes: await doc.save({ updateFieldAppearances: appearances }), filledCount };
}

/** Verso in cui va girata una foto JPEG, scritto dal telefono nei dati EXIF: 1 = già dritta. pdf-lib non lo guarda. */
function jpegOrientation(b: Buffer): number {
  for (let at = 2; at + 4 <= b.length && b[at] === 0xff && b[at + 1] !== 0xda; at += 2 + b.readUInt16BE(at + 2)) {
    if (b[at + 1] !== 0xe1 || b.toString('latin1', at + 4, at + 10) !== 'Exif\0\0') continue;
    const tiff = at + 10;
    if (tiff + 8 > b.length) return 1;
    const little = b.toString('latin1', tiff, tiff + 2) === 'II';
    const u16 = (p: number) => (p + 2 > b.length ? 0 : little ? b.readUInt16LE(p) : b.readUInt16BE(p));
    const list = tiff + (little ? b.readUInt32LE(tiff + 4) : b.readUInt32BE(tiff + 4));
    for (let i = 0, n = u16(list); i < n; i++) if (u16(list + 2 + i * 12) === 0x0112) return u16(list + 2 + i * 12 + 8) || 1;
    return 1;
  }
  return 1;
}

/** Converte un'immagine (JPG, PNG, WebP, BMP, HEIC) in PNG/JPEG incorporabile da pdf-lib. */
async function imageToEmbeddable(absPath: string, originalName: string): Promise<{ bytes: Uint8Array; kind: 'png' | 'jpg' }> {
  const ext = path.extname(originalName || absPath).toLowerCase();
  const raw = fs.readFileSync(absPath);
  // Conta che cos'è davvero: un PNG chiamato .jpg non si aprirebbe
  const isJpeg = raw[0] === 0xff && raw[1] === 0xd8;
  if (isJpeg && jpegOrientation(raw) === 1) return { bytes: raw, kind: 'jpg' };
  if (raw.length > 8 && raw.readUInt32BE(0) === 0x89504e47) return { bytes: raw, kind: 'png' };
  if (ext === '.heic') {
    const jpeg = await heicPreview(absPath);
    return { bytes: new Uint8Array(jpeg), kind: 'jpg' };
  }
  // WebP, BMP e foto da raddrizzare: @napi-rs/canvas legge anche il verso EXIF
  const img = await loadImage(raw);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return isJpeg ? { bytes: canvas.toBuffer('image/jpeg', 90), kind: 'jpg' } : { bytes: canvas.toBuffer('image/png'), kind: 'png' };
}

/**
 * Unisce PDF e immagini nell'ordine fornito, copiando solo le pagine richieste (indici 0-based).
 */
export async function mergeMediaToSinglePdf(
  items: Array<{ absPath: string; mimeType: string; originalName: string; pages?: number[]; rotations?: Record<number, number> }>
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  if (items.length === 0) throw new HttpError(400, 'Seleziona almeno un file da unire.');
  const merged = await PDFDocument.create();
  const A4_W = 595.28;
  const A4_H = 841.89;
  const MARGIN = 24;

  for (const item of items) {
    const isPdf = /\.pdf$/i.test(item.originalName) || String(item.mimeType || '').includes('pdf');
    if (isPdf) {
      const srcBytes = fs.readFileSync(item.absPath);
      const src = await loadForChange(srcBytes, item.originalName);
      const total = src.getPageCount();
      // Elenco vuoto: pagine tolte tutte, il file resta fuori. Solo senza elenco si prende intero
      const wanted = Array.isArray(item.pages)
        ? item.pages.filter((p) => Number.isInteger(p) && p >= 0 && p < total)
        : Array.from({ length: total }, (_, i) => i);
      if (wanted.length === 0) continue;
      const copied = await merged.copyPages(src, wanted);
      copied.forEach((page, idx) => {
        const srcIdx = wanted[idx]!;
        const extraRot = ((Number(item.rotations?.[srcIdx]) || 0) % 360 + 360) % 360;
        if (extraRot) {
          page.setRotation(degrees((page.getRotation().angle + extraRot) % 360));
        }
        merged.addPage(page);
      });
    } else if (/\.(jpe?g|png|webp|heic|bmp)$/i.test(item.originalName)) {
      const embedded = await imageToEmbeddable(item.absPath, item.originalName);
      const rot = ((Number(item.rotations?.[0]) || 0) % 360 + 360) % 360;
      let imgBytes = embedded.bytes;
      let imgKind = embedded.kind;
      if (rot) {
        const loaded = await loadImage(Buffer.from(embedded.bytes));
        const sideways = rot % 180 !== 0;
        const canvas = createCanvas(sideways ? loaded.height : loaded.width, sideways ? loaded.width : loaded.height);
        const ctx = canvas.getContext('2d');
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rot * Math.PI) / 180);
        ctx.drawImage(loaded, -loaded.width / 2, -loaded.height / 2);
        imgBytes = canvas.toBuffer('image/png');
        imgKind = 'png';
      }
      const img = imgKind === 'jpg'
        ? await merged.embedJpg(new Uint8Array(imgBytes)) // copia: pdf-lib legge dall'inizio della memoria, che un Buffer può condividere
        : await merged.embedPng(imgBytes);
      const landscape = img.width > img.height * 1.15;
      const pageW = landscape ? A4_H : A4_W;
      const pageH = landscape ? A4_W : A4_H;
      const maxW = pageW - MARGIN * 2;
      const maxH = pageH - MARGIN * 2;
      const scale = Math.min(maxW / img.width, maxH / img.height, 1);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const page = merged.addPage([pageW, pageH]);
      page.drawImage(img, {
        x: (pageW - drawW) / 2,
        y: (pageH - drawH) / 2,
        width: drawW,
        height: drawH
      });
    } else {
      throw new HttpError(400, `Formato non unibile in PDF: ${item.originalName}`);
    }
  }

  if (merged.getPageCount() === 0) {
    throw new HttpError(400, 'Nessuna pagina selezionata per creare il PDF unico.');
  }
  return { bytes: await merged.save(), pageCount: merged.getPageCount() };
}

/**
 * Copia fisica indipendente di un documento da `modulistica_items` in `data/uploads/<clientId>/`
 * così ogni pratica/cliente conserva il proprio storico immutabile anche dopo sync o aggiornamenti del modulo.
 */
export async function copyModulisticaToClientMedia(opts: {
  modulisticaItemId: number;
  clientId: number;
  contractId?: number | null;
  supplyPointId?: number | null;
  category?: string;
  userId: number;
  autoPrefill?: boolean;
  notes?: string | null;
}): Promise<{ mediaId: number; fileName: string; filledCount: number }> {
  const row = sqlite.prepare('SELECT * FROM modulistica_items WHERE id = ?').get(opts.modulisticaItemId) as Record<string, any> | undefined;
  if (!row) throw new HttpError(404, 'Documento di modulistica non trovato.');
  const srcAbs = fileInside(MODULISTICA_DIR, row.local_path);
  if (!srcAbs || !fs.existsSync(srcAbs)) {
    throw new HttpError(404, `Il file "${row.file_name}" non è presente sul disco locale.`);
  }

  let bytes: Uint8Array = new Uint8Array(fs.readFileSync(srcAbs));
  let filledCount = 0;
  const isPdf = /\.pdf$/i.test(String(row.file_name));
  if (opts.autoPrefill && isPdf) {
    const res = await autoPrefillGenericPdf(bytes, opts.clientId, opts.supplyPointId);
    bytes = new Uint8Array(res.bytes);
    filledCount = res.filledCount;
  }

  const ext = path.extname(String(row.file_name)).toLowerCase() || '.pdf';
  const base = safeBase(String(row.file_name)) || 'documento';
  const origName = String(row.file_name);
  const clientDir = path.join(UPLOADS_DIR, String(opts.clientId));
  fs.mkdirSync(clientDir, { recursive: true });
  const storedName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${base}${ext}`;
  const absDest = path.join(clientDir, storedName);
  fs.writeFileSync(absDest, bytes);

  const now = new Date().toISOString();
  const category = opts.category || (row.category === 'CTE' ? 'CTE_PRECOMPILATA' : row.category === 'PDA' ? 'PDA_PRECOMPILATA' : 'ALTRO');
  const noteText = opts.notes || [
    `Copia da archivio ${row.supplier_label || ''}`.trim(),
    row.expiry_date ? `scad. ${row.expiry_date}` : null,
    filledCount > 0 ? `${filledCount} campi precompilati` : null
  ].filter(Boolean).join(' · ');

  const inserted = await rowOrDrop(absDest, () => db.insert(mediaFiles).values({
    clientId: opts.clientId,
    supplyPointId: opts.supplyPointId ?? null,
    contractId: opts.contractId ?? null,
    category,
    originalName: origName,
    storedPath: path.relative(UPLOADS_DIR, absDest),
    mimeType: isPdf ? 'application/pdf' : 'application/octet-stream',
    sizeBytes: bytes.length,
    notes: noteText || null,
    uploadedByUserId: opts.userId,
    createdAt: now
  }).returning({ id: mediaFiles.id }));

  await db.insert(timelineEvents).values({
    clientId: opts.clientId,
    supplyPointId: opts.supplyPointId ?? null,
    contractId: opts.contractId ?? null,
    eventDate: localDayOf(now),
    eventType: 'PDF_GENERATO',
    supplierName: row.supplier_label || null,
    title: category === 'CTE_PRECOMPILATA' ? `Allegata CTE da firmare: ${origName}` : `Allegato documento da archivio: ${origName}`,
    documentRef: origName,
    createdByUserId: opts.userId,
    createdAt: now
  });

  return { mediaId: inserted[0]!.id, fileName: origName, filledCount };
}
