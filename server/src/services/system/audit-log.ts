/** Registro attività: quanto tempo restano gli eventi, pulizia di ogni giorno, cancellazione di un periodo. */
import { localDay } from '../../../../shared/src/local-day.js';
import { sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { AUDIT_MONTHS, getSettings } from './settings.js';

export const validAuditMonths = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= AUDIT_MONTHS.min && (v as number) <= AUDIT_MONTHS.max;

/** Per quanti mesi si tengono gli eventi; senza una scelta valida (anche dopo il ripristino di una copia più vecchia) il valore iniziale. */
export function auditMonths(): number {
  const { auditMonths: saved } = getSettings();
  return validAuditMonths(saved) ? saved : AUDIT_MONTHS.initial;
}

/** Il primo giorno che resta nel registro: lo stesso giorno di `months` mesi fa, o l'ultimo di quel mese se è più corto. */
export function firstDayKept(months = auditMonths(), now = new Date()): string {
  const last = new Date(now.getFullYear(), now.getMonth() - months + 1, 0);
  return localDay(0, new Date(last.getFullYear(), last.getMonth(), Math.min(now.getDate(), last.getDate())));
}

/** Mezzanotte (ora del PC) del giorno indicato, come istante salvato nel registro. */
export function dayStart(day: unknown, plusDays = 0): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day));
  const at = m && new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (!at || localDay(0, at) !== day) throw new HttpError(400, `Data non valida: ${String(day)}`);
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + plusDays).toISOString();
}

const count = (where: string, ...params: string[]) => (sqlite.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE ${where}`).get(...params) as { n: number }).n;

export const eventsBefore = (day: string): number => count('at < ?', dayStart(day));

/** Toglie gli eventi più vecchi della durata scelta e restituisce quanti erano. */
export function pruneAudit(): number {
  return Number(sqlite.prepare('DELETE FROM audit_log WHERE at < ?').run(dayStart(firstDayKept())).changes);
}

/** Chi cancella dal registro lascia una riga con «cancellati=» (routes/audit.ts): la toglie solo la durata, mai un'altra cancellazione di un periodo. */
const IN_PERIOD = "at >= ? AND at < ? AND NOT (method IN ('PUT', 'DELETE') AND path LIKE '/api/audit/%?cancellati=%')";
const period = (from: unknown, to: unknown): [string, string] => {
  const days: [string, string] = [dayStart(from), dayStart(to, 1)];
  if (days[0] >= days[1]) throw new HttpError(400, 'Il giorno di inizio viene dopo quello di fine');
  return days;
};
export const eventsInPeriod = (from: unknown, to: unknown): number => count(IN_PERIOD, ...period(from, to));
export function deletePeriod(from: unknown, to: unknown): number {
  return Number(sqlite.prepare(`DELETE FROM audit_log WHERE ${IN_PERIOD}`).run(...period(from, to)).changes);
}

/** Una volta al giorno, appena cambia la data: all'avvio la pulizia l'ha già fatta ensureAuditTable. */
let started = false;
export function startAuditCleanup(): void {
  if (started) return;
  started = true;
  let done = localDay();
  setInterval(() => {
    const today = localDay();
    if (today === done) return;
    try { pruneAudit(); done = today; } catch (e) { console.error('[Registro attività] pulizia non riuscita:', (e as Error).message); }
  }, 10 * 60_000).unref();
}
