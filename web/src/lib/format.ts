import { localDayOf } from '@shared/local-day';
import { locale, tr } from '../i18n';
/**
 * Formati unici dell'interfaccia (lotto v11, U3): date gg/mm/aaaa, importi in euro, giorni mancanti.
 * Le date arrivano dal server come ISO (aaaa-mm-gg o data e ora completa).
 */

/** "2026-12-31" → "31/12/2026"; valori non riconosciuti restituiti come sono; vuoto → "—". */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso);
}

/** Giorno, secondo l'orologio del PC, di un istante salvato (`createdAt`…); vuoto → "—". */
export const fmtDayOf = (stamp: string | null | undefined): string => fmtDate(stamp ? localDayOf(stamp) : stamp);

/** Data e ora locali: "31/12/2026, 18:30". */
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** "1.234,50 €", sempre con il punto delle migliaia (il formato italiano del browser lo mette solo da 10.000); vuoto → "—". */
export function fmtEuro(v: number | null | undefined): string {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return Number(v).toLocaleString(locale, { style: 'currency', currency: 'EUR', useGrouping: 'always' });
}

/** Numero con il punto delle migliaia, come gli importi: 2400 → "2.400", 12345.6 → "12.346". */
export function fmtNumber(v: number | null | undefined, decimals = 0): string {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return Number(v).toLocaleString(locale, { maximumFractionDigits: decimals, useGrouping: 'always' });
}

const DAY = 86400000;
function toDay(iso: string): number | null {
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
function todayUtc(): number {
  const n = new Date();
  return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
}

/** Giorni da oggi alla data (negativi se passata), null se la data non è valida. */
export function daysUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = toDay(iso);
  return d == null ? null : Math.round((d - todayUtc()) / DAY);
}

/** "oggi", "domani", "tra 12 giorni", "scaduta da 3 giorni"; null se la data non è valida. */
export function fmtRelativeDays(iso: string | null | undefined, pastLabel = tr('scaduta')): string | null {
  const n = daysUntil(iso);
  if (n == null) return null;
  if (n === 0) return tr('oggi');
  if (n === 1) return tr('domani');
  if (n === -1) return tr('{{pastLabel}} ieri', { pastLabel });
  return n > 0 ? tr('tra {{n}} giorni', { n }) : tr('{{pastLabel}} da {{v}} giorni', { pastLabel, v: -n });
}

/** Colore di una scadenza: rossa se passata, ambra entro `warnDays`, altrimenti neutra. */
export function expiryTone(iso: string | null | undefined, warnDays = 60): string {
  const n = daysUntil(iso);
  if (n == null) return 'text-slate-700';
  if (n < 0) return 'text-red-700';
  if (n <= warnDays) return 'text-amber-700';
  return 'text-muted';
}

/** Conteggi con singolare e plurale: "1 cliente", "3 clienti". */
export const countClients = (n: number): string => (n === 1 ? tr('1 cliente') : tr('{{n}} clienti', { n }));
export const countSupplies = (n: number): string => (n === 1 ? tr('1 fornitura') : tr('{{n}} forniture', { n }));
export const countContracts = (n: number): string => (n === 1 ? tr('1 pratica') : tr('{{n}} pratiche', { n }));
export const countMandates = (n: number): string => (n === 1 ? tr('1 mandato') : tr('{{n}} mandati', { n }));
export const countEntries = (n: number): string => (n === 1 ? tr('1 voce') : tr('{{n}} voci', { n }));
/** Contratti come li conta il portale. */
export const countPortalContracts = (n: number): string => (n === 1 ? tr('1 contratto') : tr('{{n}} contratti', { n }));
export const countSelected = (n: number): string => (n === 1 ? tr('1 selezionato') : tr('{{n}} selezionati', { n }));
export const countEvents = (n: number): string => (n === 1 ? tr('1 evento') : tr('{{n}} eventi', { n: fmtNumber(n) }));
