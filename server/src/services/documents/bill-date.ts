// Data della bolletta allegata, per i fornitori che ne chiedono una "non più vecchia di N mesi" (Verifica Regole).
// Si leggono solo i PDF con testo: foto e scansioni richiederebbero la lettura dell'immagine, lenta e con cifre incerte.
import fs from 'node:fs';
import path from 'node:path';
import { sqlite } from '../../db/connection.js';
import { monthsDiffFromToday } from '../../../../shared/src/validators.js';
import { analyzeText } from './doc-extract.js';
import { extractPdfText } from './pdf-text.js';
import { resolveStoredFile } from '../files/stored-files.js';

interface Bill { id: number; category: string; originalName: string; storedPath: string; issueDate: string | null; supplyPointId: number | null }

/** Bollette lette per ogni verifica, dalla più recente caricata: le altre valgono come non lette. */
const MAX_READ = 12;
/** Date già lette: il file di un allegato non cambia mai, quindi basta una lettura per ogni avvio. */
const known = new Map<number, string | null>();

async function billDate(b: Bill): Promise<string | null> {
  if (b.issueDate) return b.issueDate;
  if (path.extname(b.originalName).toLowerCase() !== '.pdf') return null;
  const seen = known.get(b.id);
  if (seen !== undefined) return seen;
  const file = resolveStoredFile(b);
  if (!file) return null;
  let date: string | null = null;
  try {
    date = analyzeText((await extractPdfText(new Uint8Array(await fs.promises.readFile(file)))).text, {}).docDate;
  } catch { /* PDF che non si legge: data da guardare a mano */ }
  known.set(b.id, date);
  return date;
}

/** Data più recente tra le bollette, null se non si sa. Una data vecchia non vale se un'altra bolletta non si è letta: potrebbe essere più recente. */
async function newest(bills: Bill[], maxMonths: number): Promise<string | null> {
  const dates = await Promise.all(bills.slice(0, MAX_READ).map(billDate));
  const last = dates.filter((d) => d !== null).sort().at(-1) ?? null;
  const allRead = bills.length <= MAX_READ && dates.every((d) => d !== null);
  return last && !allRead && (monthsDiffFromToday(last) ?? 0) > maxMonths ? null : last;
}

/**
 * Data della bolletta allegata per la fornitura della pratica: quelle dell'utenza scelta o, se non ne ha, quelle del cliente
 * non collegate a un'utenza. Luce e gas insieme: conta la più vecchia delle due.
 */
export async function latestBillDate(clientId: number, commodity: string, supplyPointId: number | null, maxMonths: number): Promise<string | null> {
  const all = sqlite.prepare(
    `SELECT id, category, original_name as originalName, stored_path as storedPath, issue_date as issueDate, supply_point_id as supplyPointId
       FROM media_files WHERE client_id = ? AND category IN ('BOLLETTA_LUCE', 'BOLLETTA_GAS') ORDER BY id DESC`
  ).all(clientId) as unknown as Bill[];
  const dates: Array<string | null> = [];
  for (const c of commodity === 'DUAL' ? ['LUCE', 'GAS'] : [commodity]) {
    let bills = all.filter((b) => b.category === `BOLLETTA_${c}`);
    if (supplyPointId && commodity !== 'DUAL') {
      const own = bills.filter((b) => b.supplyPointId === supplyPointId);
      bills = own.length ? own : bills.filter((b) => b.supplyPointId === null);
    }
    if (bills.length) dates.push(await newest(bills, maxMonths));
  }
  return dates.length && dates.every((d) => d !== null) ? dates.sort()[0] : null;
}
