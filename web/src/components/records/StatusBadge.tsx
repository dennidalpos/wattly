import { tr } from '../../i18n';

const STATUS_MAP: Record<string, { label: string; cls: string }> = {
  ATTIVO: { label: tr('Attivo'), cls: 'bg-emerald-100 text-emerald-800' },
  PAGATO: { label: tr('Pagato'), cls: 'bg-emerald-100 text-emerald-800' },
  DA_FATTURARE: { label: tr('Da fatturare'), cls: 'bg-sky-100 text-brand' },
  IN_LAVORAZIONE: { label: tr('In lavorazione'), cls: 'bg-sky-100 text-brand' },
  QUALITY_CALL_OTP: { label: tr('In verifica (chiamata o codice OTP)'), cls: 'bg-amber-100 text-amber-800' },
  FIRMATO: { label: tr('Firmato'), cls: 'bg-sky-100 text-brand' },
  BOZZA: { label: tr('Bozza'), cls: 'bg-slate-100 text-slate-700' },
  KO: { label: tr('KO o annullato'), cls: 'bg-rose-100 text-rose-800' },
  SCADUTO: { label: tr('Scaduto'), cls: 'bg-rose-100 text-rose-800' },
  SUPERATO: { label: tr('Sostituito da una pratica nuova'), cls: 'bg-slate-100 text-slate-600' },
  CHIUSO: { label: tr('Chiuso'), cls: 'bg-slate-100 text-slate-600' }
};

/** Tutti gli stati di una pratica, nell'ordine in cui avanza. */
export const CONTRACT_STATUSES = ['BOZZA', 'FIRMATO', 'IN_LAVORAZIONE', 'QUALITY_CALL_OTP', 'ATTIVO', 'DA_FATTURARE', 'PAGATO', 'KO', 'SCADUTO', 'SUPERATO', 'CHIUSO'];

/** Testo dello stato di una pratica nella lingua scelta. */
export const statusLabel = (status?: string | null): string => STATUS_MAP[(status || '').toUpperCase()]?.label || status || 'N/D';

const OPERATION_MAP: Record<string, string> = {
  SWITCH: tr('Cambio fornitore (switch)'), VOLTURA: tr('Voltura'), SUBENTRO: tr('Subentro'), PRIMA_ATTIVAZIONE: tr('Prima attivazione'), RINNOVO: tr('Rinnovo'),
  STORICO_BOLLETTA: tr('Storico da bolletta')
};
/** Testo del tipo di operazione nella lingua scelta; un codice sconosciuto resta com'è. */
export const operationLabel = (code?: string | null): string => OPERATION_MAP[(code || '').toUpperCase()] || code || '—';

/** Tipi di prezzo di un'offerta, nell'ordine in cui si scelgono. */
export const PRICE_TYPES: Array<[string, string]> = [['FIX', tr('Fisso (FIX)')], ['VAR', tr('Variabile (VAR)')], ['MISTA', tr('Mista')], ['TUTELA', tr('Tutela')], ['STG', tr('STG')]];
export const priceTypeLabel = (code?: string | null): string => PRICE_TYPES.find(([k]) => k === code)?.[1] ?? code ?? '';

/** Valori scritti sulle pratiche non collegate a un mandato: inserite a mano ('Senza mandato', prima 'Portale mandante') o arrivate da un portale ('Portale'). */
export const isNoMandate = (channel?: string | null): boolean => ['Senza mandato', 'Portale mandante', 'Portale'].includes(channel ?? '');

/** Mandato scritto sulla pratica: quelli diretti sono salvati come "Diretto <fornitore>". */
export const channelLabel = (channel?: string | null): string => {
  if (isNoMandate(channel)) return tr('Senza mandato');
  const direct = /^Diretto (.+)$/.exec(channel || '');
  return direct ? tr('Diretto {{name}}', { name: direct[1] }) : channel || '—';
};

export function StatusBadge({ status }: { status?: string | null }) {
  const s = (status || '').toUpperCase();
  const info = STATUS_MAP[s] || { label: status || 'N/D', cls: 'bg-slate-100 text-slate-700' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${info.cls}`}>
      {info.label}
    </span>
  );
}

export const clientTypeLabel = (type?: string | null): string => (type === 'BUSINESS' ? tr('Azienda / P.IVA') : type === 'CONDOMINIUM' ? tr('Condominio') : tr('Privato'));

/** Privato, azienda o condominio: un dato, non uno stato, quindi senza colore. */
export function ClientTypeLabel({ type }: { type?: string | null }) {
  return <span className="text-slate-700">{clientTypeLabel(type)}</span>;
}
