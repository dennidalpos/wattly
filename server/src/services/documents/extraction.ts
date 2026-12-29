// Lettura assistita di una bolletta caricata per creare un nuovo cliente (5B.2).
// La lettura propone i dati nel modulo "Nuovo cliente da bolletta": niente viene salvato finché l'utente non conferma.
// (Fase 33: tolte la revisione delle proposte sui documenti importati e la scansione dell'archivio, servite una tantum.)

import { sqlite } from '../../db/connection.js';
import { visibleSupplier } from '../modules/module-scope.js';
import { analyzeText, FIELD_LABELS, type DocAnalysis, type ExtractCandidate } from './doc-extract.js';
import { ocrDocument, type OcrOptions } from './ocr.js';
import { extractPdfText } from './pdf-text.js';
import { billHints, modulePatterns } from '../../plugins/index.js';

type Row = Record<string, unknown>;

/** Fornitori da riconoscere: parole chiave dei moduli più i nomi del catalogo fornitori. */
export function supplierPatterns(): Array<{ name: string; re: RegExp }> {
  const list = [...modulePatterns()];
  const known = new Set(list.map((s) => s.name.toLowerCase()));
  const names = sqlite.prepare(`SELECT s.name FROM suppliers s WHERE ${visibleSupplier('s')}`).all() as Array<{ name: string }>;
  for (const { name } of names) {
    if (!name || known.has(name.toLowerCase())) continue;
    const escaped = name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    list.push({ name, re: new RegExp(`\\b${escaped}\\b`, 'gi') });
  }
  return list;
}

/** Legge un documento in memoria: PDF con testo, oppure foto e PDF scansionati (`ocr`: testo letto dall'immagine). */
export async function analyzeDocument(buf: Uint8Array, ext: string, ctx: { displayName?: string | null; clientType?: string | null } = {}, ocr: OcrOptions = {}): Promise<DocAnalysis & { pages: number; ocr: boolean }> {
  const full = { ...ctx, supplierPatterns: supplierPatterns(), billHints: billHints() };
  if (ext === '.pdf') {
    const t = await extractPdfText(buf);
    const a = analyzeText(t.text, full);
    if (!a.isScan) return { ...a, pages: t.pages, ocr: false };
  }
  const r = await ocrDocument(buf, ext, ocr);
  return { ...analyzeText(r.text, { ...full, ocr: true }), pages: r.pages, ocr: true };
}

interface NewClientSuggestion {
  client: Record<string, string>;
  supplyPoints: Array<{ commodity: 'LUCE' | 'GAS'; code: string; fields: Record<string, string> }>;
  confidence: Record<string, number>;
}

export function suggestFromAnalysis(a: DocAnalysis): NewClientSuggestion {
  const best = new Map<string, ExtractCandidate>();
  for (const c of a.candidates) {
    const k = c.target === 'CLIENT' ? `C:${c.field}` : `S:${c.code}:${c.field}`;
    const prev = best.get(k);
    if (!prev || c.confidence > prev.confidence) best.set(k, c);
  }
  const client: Record<string, string> = {};
  const confidence: Record<string, number> = {};
  for (const c of best.values()) {
    if (c.target !== 'CLIENT') continue;
    client[c.field] = c.value;
    confidence[c.field] = c.confidence;
  }
  if (!client.cognome && a.holderName && !client.partitaIva) {
    const parts = a.holderName.split(/\s+/);
    if (parts.length >= 2) { client.cognome = parts.slice(-1).join(' '); client.nome = parts.slice(0, -1).join(' '); confidence.cognome = 40; confidence.nome = 40; }
  }
  const isBusiness = Boolean(client.partitaIva || client.cfAzienda) && !client.codiceFiscale;
  client.clientType = isBusiness ? 'BUSINESS' : 'PRIVATE';
  if (isBusiness && a.holderName) client.ragioneSociale = a.holderName;
  const supplyPoints = a.codes.map((code) => {
    const fields: Record<string, string> = {};
    for (const c of best.values()) {
      if (c.target === 'SUPPLY_POINT' && c.code === code.code) fields[c.field] = c.value;
    }
    return { commodity: code.commodity, code: code.code, fields };
  });
  return { client, supplyPoints, confidence };
}

/** Schede già presenti con lo stesso POD/PDR, codice fiscale o P.IVA (avviso prima di creare il cliente). */
export function findDuplicates(s: NewClientSuggestion): Array<{ clientId: number; displayName: string; agentId: number; reason: string }> {
  const out: Array<{ clientId: number; displayName: string; agentId: number; reason: string }> = [];
  const push = (r: Row | undefined, reason: string) => {
    if (r && !out.find((x) => x.clientId === Number(r.id))) out.push({ clientId: Number(r.id), displayName: String(r.display_name), agentId: Number(r.assigned_agent_id), reason });
  };
  for (const sp of s.supplyPoints) {
    const rows = sqlite
      .prepare('SELECT c.id, c.display_name, c.assigned_agent_id FROM supply_points s JOIN clients c ON c.id = s.client_id WHERE UPPER(s.code) = ?')
      .all(sp.code.toUpperCase()) as unknown as Row[];
    rows.forEach((r) => push(r, `${sp.commodity === 'LUCE' ? 'POD' : 'PDR'} ${sp.code} già presente`));
  }
  for (const [field, col] of [['codiceFiscale', 'codice_fiscale'], ['partitaIva', 'partita_iva']] as const) {
    const v = s.client[field];
    if (!v) continue;
    const rows = sqlite.prepare(`SELECT id, display_name, assigned_agent_id FROM clients WHERE UPPER(${col}) = ?`).all(v.toUpperCase()) as unknown as Row[];
    rows.forEach((r) => push(r, `${FIELD_LABELS[field]} già presente`));
  }
  return out;
}
