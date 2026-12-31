import { CONTACT_OUTCOMES, type ContactOutcome } from '@shared/callbacks';
import { localDay } from '@shared/local-day';
import { api } from '../../api/client';
import { fmtDate } from '../../lib/format';
import { tr } from '../../i18n';

const LABELS: Record<ContactOutcome, string> = {
  NON_RISPONDE: tr('Non risponde'), DA_RICHIAMARE: tr('Da richiamare'), INTERESSATO: tr('Interessato'), NON_INTERESSATO: tr('Non interessato')
};
export const OUTCOMES = CONTACT_OUTCOMES.map((code) => ({ code, label: LABELS[code] }));
/** Testo dell'esito nella lingua scelta; vuoto se non è stato indicato. */
export const outcomeLabel = (code?: string | null): string => LABELS[code as ContactOutcome] ?? '';

const TONE: Record<ContactOutcome, string> = {
  NON_RISPONDE: 'bg-slate-100 text-slate-700', DA_RICHIAMARE: 'bg-amber-100 text-amber-900', INTERESSATO: 'bg-emerald-100 text-emerald-800', NON_INTERESSATO: 'bg-slate-100 text-slate-700'
};
export function OutcomeBadge({ code }: { code?: string | null }) {
  return outcomeLabel(code) ? <span className={`px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${TONE[code as ContactOutcome]}`}>{outcomeLabel(code)}</span> : null;
}

/** Ultimo contatto di un cliente e, sotto, il richiamo aperto: in rosso se è arretrato. */
export function LastContact({ date, outcome, callbackDate }: { date?: string | null; outcome?: string | null; callbackDate?: string | null }) {
  if (!date && !callbackDate) return <span className="text-muted">—</span>;
  return (
    <>
      {date && <div className="max-md:inline">{fmtDate(date)}</div>}
      {outcomeLabel(outcome) && <div className="text-xs text-muted max-md:inline max-md:ml-1">{outcomeLabel(outcome)}</div>}
      {callbackDate && <div className={`text-xs font-medium max-md:inline max-md:ml-1 ${callbackDate < localDay() ? 'text-rose-700' : 'text-amber-800'}`}>{tr('richiamo il {{date}}', { date: fmtDate(callbackDate) })}</div>}
    </>
  );
}

export interface ClientCallback { id: number; contractId: number | null; eventId: number | null; dueDate: string; doneAt: string | null }

export const finishCallback = (clientId: number, id: number) => api(`/api/clients/${clientId}/callbacks/${id}/done`, { method: 'POST' });
