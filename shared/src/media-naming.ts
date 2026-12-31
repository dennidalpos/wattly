/**
 * Classificazione e rinominazione standard dei documenti sensibili (condiviso tra browser e server).
 * Formato: PREFISSO_STANDARD[ - testo libero opzionale].ext
 */

export const MEDIA_CATEGORIES = [
  { value: 'CI_FRONTE_RETRO', label: 'Carta d\'identità' },
  { value: 'PATENTE', label: 'Patente' },
  { value: 'PASSAPORTO', label: 'Passaporto' },
  { value: 'PERMESSO_SOGGIORNO', label: 'Permesso di soggiorno' },
  { value: 'TESSERA_SANITARIA', label: 'Tessera sanitaria' },
  { value: 'VISURA_CAMERALE', label: 'Visura camerale' },
  { value: 'NOMINA_AMMINISTRATORE', label: 'Nomina amministratore / delibera' },
  { value: 'BOLLETTA_LUCE', label: 'Bolletta luce' },
  { value: 'BOLLETTA_GAS', label: 'Bolletta gas' },
  { value: 'SCHEDA_SINTETICA', label: 'Scheda sintetica' },
  { value: 'PDA_FIRMATA', label: 'Contratto firmato' },
  { value: 'PRIVACY_FIRMATA', label: 'Privacy firmata' },
  { value: 'PDA_PRECOMPILATA', label: 'PDA da firmare' },
  { value: 'CTE_PRECOMPILATA', label: 'CTE da firmare' },
  { value: 'CTE_FIRMATA', label: 'CTE firmata' },
  { value: 'CTE_RINNOVO_PMU', label: 'CTE / rinnovo' },
  { value: 'DOC_INTESTATARIO_CC', label: 'Documento intestatario C/C diverso' },
  { value: 'MODULO_IVA_ACCISE', label: 'Modulo IVA / accise' },
  { value: 'DELEGA_TITOLO_IMMOBILE', label: 'Delega / titolo immobile' },
  { value: 'MODULO_UNIVERSALE_PDF', label: 'Scheda raccolta dati' },
  { value: 'ALTRO', label: 'Altro' }
] as const;

export type MediaCategoryValue = (typeof MEDIA_CATEGORIES)[number]['value'];

export const CATEGORY_STANDARD_PREFIX: Record<string, string> = {
  CI_FRONTE_RETRO: 'CARTA_IDENTITA',
  PATENTE: 'PATENTE',
  PASSAPORTO: 'PASSAPORTO',
  PERMESSO_SOGGIORNO: 'PERMESSO_SOGGIORNO',
  TESSERA_SANITARIA: 'TESSERA_SANITARIA',
  VISURA_CAMERALE: 'VISURA_CAMERALE',
  NOMINA_AMMINISTRATORE: 'NOMINA_AMMINISTRATORE',
  BOLLETTA_LUCE: 'BOLLETTA_LUCE',
  BOLLETTA_GAS: 'BOLLETTA_GAS',
  SCHEDA_SINTETICA: 'SCHEDA_SINTETICA',
  PDA_FIRMATA: 'CONTRATTO_FIRMATO',
  PRIVACY_FIRMATA: 'PRIVACY_FIRMATA',
  PDA_PRECOMPILATA: 'PDA_DA_FIRMARE',
  CTE_PRECOMPILATA: 'CTE_DA_FIRMARE',
  CTE_FIRMATA: 'CTE_FIRMATA',
  CTE_RINNOVO_PMU: 'CTE_RINNOVO',
  DOC_INTESTATARIO_CC: 'DOC_INTESTATARIO_CC',
  MODULO_IVA_ACCISE: 'MODULO_IVA_ACCISE',
  DELEGA_TITOLO_IMMOBILE: 'DELEGA_TITOLO_IMMOBILE',
  MODULO_UNIVERSALE_PDF: 'SCHEDA_RACCOLTA_DATI',
  ALTRO: 'ALTRO'
};

const VALID_CATEGORIES = new Set<string>(MEDIA_CATEGORIES.map((c) => c.value));

export function isValidMediaCategory(v: string): v is MediaCategoryValue {
  return VALID_CATEGORIES.has(String(v || '').trim());
}

/** Categorie che rappresentano un documento generato/caricato in attesa di firma. */
export const PENDING_SIGNATURE_CATEGORIES: readonly MediaCategoryValue[] = [
  'PDA_PRECOMPILATA',
  'CTE_PRECOMPILATA',
  'MODULO_UNIVERSALE_PDF'
] as const;

/** Categoria di destinazione quando si importa la versione firmata di un documento in attesa. */
export const SIGNED_CATEGORY_FOR: Record<string, MediaCategoryValue> = {
  PDA_PRECOMPILATA: 'PDA_FIRMATA',
  CTE_PRECOMPILATA: 'CTE_FIRMATA',
  MODULO_UNIVERSALE_PDF: 'MODULO_UNIVERSALE_PDF'
};

/** Quali documenti in attesa di firma vengono sostituiti caricando una copia firmata di una data categoria. */
export const PENDING_CATEGORY_FOR_SIGNED: Record<string, readonly string[]> = {
  PDA_FIRMATA: ['PDA_PRECOMPILATA'],
  CTE_FIRMATA: ['CTE_PRECOMPILATA'],
  PRIVACY_FIRMATA: ['MODULO_UNIVERSALE_PDF']
};

/** Vero se l'allegato è ancora in attesa di firma (per categoria o descrizione generata). */
export function isPendingSignatureMedia(m: { category?: string | null; originalName?: string | null; notes?: string | null }): boolean {
  const cat = String(m.category || '');
  if (cat === 'PDA_PRECOMPILATA' || cat === 'CTE_PRECOMPILATA') return true;
  if (cat === 'MODULO_UNIVERSALE_PDF') {
    const meta = `${m.originalName || ''} ${m.notes || ''}`.toLowerCase();
    return !/firmat[ao]/.test(meta);
  }
  return false;
}

/** Ripulisce il testo opzionale lasciando lettere accentate italiane, cifre, spazi, trattini e parentesi. */
export function sanitizeCustomSuffix(raw?: string | null): string {
  return String(raw ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.\-_]+|[\s.\-_]+$/g, '')
    .slice(0, 80)
    .replace(/[\s.\-_]+$/g, '');
}

function extOf(filename?: string | null): string {
  const s = String(filename ?? '').trim();
  const dot = s.lastIndexOf('.');
  if (dot <= 0 || dot === s.length - 1) return '';
  const ext = s.slice(dot).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '';
}

function splitExt(filename: string): { stem: string; ext: string } {
  const ext = extOf(filename);
  return { stem: ext ? filename.slice(0, -ext.length) : filename, ext };
}

/** Compone il nome file standard: `PREFISSO_STANDARD[ - testo libero][ (n)].ext`. */
export function formatStandardMediaName(
  category: string,
  customText?: string | null,
  originalFilename?: string | null,
  indexSuffix?: number
): string {
  const prefix = CATEGORY_STANDARD_PREFIX[category] || 'ALTRO';
  const suffix = sanitizeCustomSuffix(customText);
  const ext = extOf(originalFilename);
  const base = suffix ? `${prefix} - ${suffix}` : prefix;
  const idx = indexSuffix && Number.isInteger(indexSuffix) && indexSuffix > 0 ? ` (${indexSuffix})` : '';
  return `${base}${idx}${ext}`;
}

/** Estrae il testo libero opzionale da un nome file già salvato per precompilare la rinomina. */
export function extractCustomSuffix(originalName: string, category: string): string {
  const { stem } = splitExt(String(originalName ?? '').trim());
  const prefix = CATEGORY_STANDARD_PREFIX[category] || 'ALTRO';
  const stripIndex = (s: string) => s.replace(/\s+\(\d+\)$/, '').trim();
  if (stem.toUpperCase() === prefix) return '';
  const head = `${prefix} - `;
  if (stem.toUpperCase().startsWith(head)) {
    return stripIndex(stem.slice(head.length));
  }
  const headIndexed = new RegExp(`^${prefix}\\s+\\(\\d+\\)$`, 'i');
  if (headIndexed.test(stem)) return '';
  return stripIndex(stem);
}

/** Garantisce unicità del nome file tra gli allegati dello stesso cliente (case-insensitive). */
export function uniqueStandardMediaName(baseName: string, existingNames: Iterable<string>): string {
  const used = new Set<string>();
  for (const name of existingNames) used.add(String(name ?? '').trim().toLowerCase());
  if (!used.has(baseName.toLowerCase())) return baseName;
  const { stem, ext } = splitExt(baseName);
  const cleanStem = stem.replace(/\s+\(\d+\)$/, '');
  for (let n = 2; n < 10000; n++) {
    const candidate = `${cleanStem} (${n})${ext}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return `${cleanStem} (${Date.now()})${ext}`;
}
