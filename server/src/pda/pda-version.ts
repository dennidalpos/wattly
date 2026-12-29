/**
 * PDF di base delle PDA e loro versione. Ogni PDA è calibrata su un documento del fornitore, copiato una volta in templates/pda: se in Modulistica
 * quel documento è stato cambiato, sostituito o ritirato, la PDA è superata e non si compila finché il suo modello non corrisponde di nuovo.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MODULISTICA_DIR, sqlite, TEMPLATES_DIR } from '../db/connection.js';
import { pdaTemplates } from '../plugins/index.js';
import { fileInside } from '../services/files/stored-files.js';
import type { PdaTemplate } from './pda-types.js';

const PDA_TEMPLATES_DIR = path.join(TEMPLATES_DIR, 'pda');
fs.mkdirSync(PDA_TEMPLATES_DIR, { recursive: true });

interface ModRow { file_name: string; local_path: string | null; is_local: number; removed_at: string | null }

/**
 * Restituisce il percorso del PDF base della PDA. Se manca nella cartella dei template,
 * lo recupera dall'archivio Modulistica interno (stesso fornitore e stesso nome file), meglio se è ancora pubblicato.
 */
export function resolvePdaTemplateFile(t: PdaTemplate): string | null {
  const target = path.join(PDA_TEMPLATES_DIR, t.file);
  if (fs.existsSync(target)) return target;
  const row = sqlite
    .prepare(
      `SELECT local_path FROM modulistica_items
       WHERE supplier_slug = ? AND file_name = ? AND is_local = 1 AND local_path IS NOT NULL
       ORDER BY removed_at IS NOT NULL, id DESC LIMIT 1`
    )
    .get(t.supplierSlug, t.sourceFileName) as { local_path: string } | undefined;
  const src = fileInside(MODULISTICA_DIR, row?.local_path ?? null);
  if (!src) return null;
  fs.copyFileSync(src, target);
  return target;
}

type PdaVersionStatus = 'OK' | 'AGGIORNATA' | 'NUOVA_VERSIONE' | 'NON_PUBBLICATA' | 'NON_VERIFICABILE';
export interface PdaVersionCheck { status: PdaVersionStatus; /** Superata: non si sceglie e non si compila */ superseded: boolean; message: string; newerFileName?: string }

const hashCache = new Map<string, { key: string; hash: string }>();
function fileHash(file: string): string | null {
  try {
    const st = fs.statSync(file);
    const key = `${st.size}:${st.mtimeMs}`;
    const c = hashCache.get(file);
    if (c && c.key === key) return c.hash;
    const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    hashCache.set(file, { key, hash });
    return hash;
  } catch {
    return null;
  }
}

const VERSION_RE = /\d{1,4}[-_.]\d{1,2}[-_.]\d{2,4}|\d{6,8}|v\s?\d+(\.\d+)?/g;
const plainName = (name: string): string => name.toLowerCase().replace(/\.pdf$/i, '');

/** Nome "senza versione": toglie le date (20261028, 28-10-2026) per riconoscere le edizioni successive. */
const versionlessName = (name: string): string => plainName(name).replace(VERSION_RE, '#').replace(/[\s_-]+/g, ' ').trim();

/** Data o numero dell'edizione scritti nel nome, confrontabili tra loro; null se non si capisce. */
function editionOf(name: string): number | null {
  const found = plainName(name).match(VERSION_RE);
  if (found?.length !== 1) return null;
  const text = found[0];
  if (text.startsWith('v')) return Number(text.slice(1));
  const parts = text.split(/[-_.]/);
  const digits = parts.join('');
  const day = (y: string, m: string, d = '00') => (/^20\d\d$/.test(y) && Number(m) >= 1 && Number(m) <= 12 && Number(d) <= 31 ? Number(y + m.padStart(2, '0') + d.padStart(2, '0')) : null);
  if (parts.length === 3) return parts[0].length === 4 ? day(parts[0], parts[1], parts[2]) : day(parts[2].padStart(4, '20'), parts[1], parts[0]);
  if (digits.length === 8) return day(digits.slice(0, 4), digits.slice(4, 6), digits.slice(6)) ?? day(digits.slice(4), digits.slice(2, 4), digits.slice(0, 2));
  return digits.length === 6 ? day(digits.slice(0, 4), digits.slice(4)) ?? day(digits.slice(2), digits.slice(0, 2)) : null;
}
/** Un'altra edizione vale come più nuova se il nome non dice il contrario: il fornitore può lasciare pubblicate anche quelle vecchie. */
function laterEdition(other: string, own: string): boolean {
  const [a, b] = [editionOf(other), editionOf(own)];
  return a === null || b === null || a > b;
}

const superseded = (status: PdaVersionStatus, message: string, newerFileName?: string): PdaVersionCheck => ({ status, superseded: true, message, newerFileName });
const usable = (status: PdaVersionStatus, message: string): PdaVersionCheck => ({ status, superseded: false, message });

/** Confronta il PDF base della PDA con i documenti del fornitore, compresi quelli ritirati: la storia serve a capire che è stato sostituito. */
export function checkPdaVersion(t: PdaTemplate): PdaVersionCheck {
  const target = resolvePdaTemplateFile(t);
  if (!target) return usable('NON_VERIFICABILE', 'PDF base non ancora disponibile.');
  const rows = sqlite
    .prepare('SELECT file_name, local_path, is_local, removed_at FROM modulistica_items WHERE supplier_slug = ? ORDER BY id DESC')
    .all(t.supplierSlug) as unknown as ModRow[];
  if (!rows.length) return usable('NON_VERIFICABILE', 'Nessun documento del fornitore in Modulistica.');

  const same = rows.filter((r) => r.file_name === t.sourceFileName);
  const live = same.filter((r) => !r.removed_at);
  const base = versionlessName(t.sourceFileName);
  const newer = rows.find(
    (r) => !r.removed_at && r.file_name !== t.sourceFileName && /\.pdf$/i.test(r.file_name) && base.includes('#') && versionlessName(r.file_name) === base && laterEdition(r.file_name, t.sourceFileName)
  );
  if (newer) return superseded('NUOVA_VERSIONE', `Il fornitore ha pubblicato una versione più recente («${newer.file_name}») e questa PDA usa ancora «${t.sourceFileName}». Compila a mano quella nuova, in Offerte → Documenti e CTE: la PDA torna disponibile quando viene aggiornato il modulo che la porta.`, newer.file_name);

  const files = live.flatMap((r) => (r.is_local ? fileInside(MODULISTICA_DIR, r.local_path) ?? [] : []));
  const own = files.length ? fileHash(target) : null;
  const hashes = own ? files.map(fileHash).filter(Boolean) : [];
  // Lo stesso documento può esserci due volte (due portali, una copia a mano): basta che una corrisponda
  if (hashes.length && !hashes.includes(own)) {
    return superseded('AGGIORNATA', `Il fornitore ha cambiato «${t.sourceFileName}» dopo che questa PDA è stata preparata. Compila a mano il documento attuale, in Offerte → Documenti e CTE: la PDA torna disponibile quando viene aggiornato il modulo che la porta.`);
  }
  if (hashes.length) return usable('OK', 'Corrisponde al documento pubblicato in Modulistica.');
  if (same.length && !live.length) {
    return superseded('NON_PUBBLICATA', `Il fornitore non pubblica più «${t.sourceFileName}»: chiedi all'agenzia quale documento usare adesso. La PDA torna disponibile se il documento viene ripubblicato o quando viene aggiornato il modulo che la porta.`);
  }
  return usable('NON_VERIFICABILE', `"${t.sourceFileName}" non è presente nell'archivio Modulistica.`);
}

/** C'è almeno una PDA che si può compilare. */
export const anyPdaUsable = (): boolean => pdaTemplates().some((t) => !checkPdaVersion(t).superseded);
