import React from 'react';
import { tr } from '../i18n';

const STATUS_MAP: Record<string, { label: string; cls: string }> = {
  ATTIVO: { label: tr('Attivo'), cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  PAGATO: { label: tr('Pagato'), cls: 'bg-teal-100 text-teal-800 border-teal-200' },
  DA_FATTURARE: { label: tr('Da Fatturare'), cls: 'bg-sky-100 text-brand border-sky-200' },
  IN_LAVORAZIONE: { label: tr('In Lavorazione'), cls: 'bg-sky-100 text-brand border-sky-200' },
  QUALITY_CALL_OTP: { label: tr('Quality Call / OTP'), cls: 'bg-amber-100 text-amber-800 border-amber-200' },
  FIRMATO: { label: tr('Firmato'), cls: 'bg-sky-100 text-brand border-sky-200' },
  BOZZA: { label: tr('Bozza'), cls: 'bg-slate-100 text-slate-700 border-line' },
  KO: { label: tr('KO / Annullato'), cls: 'bg-rose-100 text-rose-800 border-rose-200' },
  SCADUTO: { label: tr('Scaduto'), cls: 'bg-rose-100 text-rose-800 border-rose-200' },
  SUPERATO: { label: tr('Superato'), cls: 'bg-slate-100 text-slate-600 border-line' },
  CHIUSO: { label: tr('Chiuso'), cls: 'bg-zinc-100 text-zinc-600 border-zinc-200' }
};

/** Tutti gli stati di una pratica, nell'ordine in cui avanza. */
export const CONTRACT_STATUSES = ['BOZZA', 'FIRMATO', 'IN_LAVORAZIONE', 'QUALITY_CALL_OTP', 'ATTIVO', 'DA_FATTURARE', 'PAGATO', 'KO', 'SCADUTO', 'SUPERATO', 'CHIUSO'];

/** Testo dello stato di una pratica nella lingua scelta. */
export const statusLabel = (status?: string | null): string => STATUS_MAP[(status || '').toUpperCase()]?.label || status || 'N/D';

const OPERATION_MAP: Record<string, string> = {
  SWITCH: tr('Switch'), VOLTURA: tr('Voltura'), SUBENTRO: tr('Subentro'), PRIMA_ATTIVAZIONE: tr('Prima Attivazione'), RINNOVO: tr('Rinnovo'),
  STORICO_BOLLETTA: tr('Storico da bolletta')
};
/** Testo del tipo di operazione nella lingua scelta; un codice sconosciuto resta com'è. */
export const operationLabel = (code?: string | null): string => OPERATION_MAP[(code || '').toUpperCase()] || code || '—';

/** Mandato scritto sulla pratica: quelli diretti sono salvati come "Diretto <fornitore>". */
export const channelLabel = (channel?: string | null): string => {
  const direct = /^Diretto (.+)$/.exec(channel || '');
  return direct ? tr('Diretto {{name}}', { name: direct[1] }) : channel || '—';
};

export function StatusBadge({ status }: { status?: string | null }) {
  const s = (status || '').toUpperCase();
  const info = STATUS_MAP[s] || { label: status || 'N/D', cls: 'bg-slate-100 text-slate-700 border-line' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border ${info.cls}`}>
      {info.label}
    </span>
  );
}

export function ClientTypeBadge({ type }: { type?: string | null }) {
  if (type === 'BUSINESS') {
    return <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-orange-100 text-orange-800">{tr('Azienda / P.IVA')}</span>;
  }
  if (type === 'CONDOMINIUM') {
    return <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-purple-100 text-purple-800">{tr('Condominio')}</span>;
  }
  return <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-sky-100 text-brand">{tr('Privato')}</span>;
}
