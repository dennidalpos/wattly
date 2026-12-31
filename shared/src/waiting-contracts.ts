/** Pratiche ferme prima dell'attivazione: da quanti giorni aspettano e da quando si segnalano. Una regola sola per Oggi e per gli avvisi in alto. */
import { localDayOf } from './local-day.js';

/** Giorni dopo cui segnalare: si cambiano in Impostazioni → Azienda. In lavorazione e in verifica ne hanno uno solo: in tutti e due i casi si aspetta il fornitore. */
export interface WaitingThresholds { waitingDraftDays: number; waitingSignedDays: number; waitingProcessDays: number }

const THRESHOLD_OF = {
  BOZZA: 'waitingDraftDays',
  FIRMATO: 'waitingSignedDays',
  IN_LAVORAZIONE: 'waitingProcessDays',
  QUALITY_CALL_OTP: 'waitingProcessDays'
} as const satisfies Record<string, keyof WaitingThresholds>;
export type WaitingStatus = keyof typeof THRESHOLD_OF;
export const WAITING_STATUSES = Object.keys(THRESHOLD_OF) as WaitingStatus[];

/** Giorni di calendario da `since` (un giorno o un istante) a `today`; null senza una data leggibile. */
export function waitingDays(since: string | null | undefined, today: string): number | null {
  const days = since ? (Date.parse(today) - Date.parse(localDayOf(since))) / 86400000 : NaN;
  return Number.isFinite(days) ? days : null;
}

/** Da quanti giorni la pratica è ferma, o null se non lo è: un altro stato, o la soglia non ancora raggiunta. */
export function stuckDays(status: string, since: string | null | undefined, thresholds: WaitingThresholds, today: string): number | null {
  if (!Object.hasOwn(THRESHOLD_OF, status)) return null;
  const days = waitingDays(since, today);
  return days !== null && days >= thresholds[THRESHOLD_OF[status as WaitingStatus]] ? days : null;
}
