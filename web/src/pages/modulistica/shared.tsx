import { useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, FileText, XCircle } from 'lucide-react';
import { canPreview } from '../../components/files/FilePreview';
import { fmtDate } from '../../lib/format';
import { tr } from '../../i18n';

export const CATEGORIES = [
  { value: 'CTE', label: tr('CTE e offerte') },
  { value: 'PDA', label: tr('PDA / Contratti') },
  { value: 'VADEMECUM', label: tr('Vademecum / Zone / REMI') },
  { value: 'QUALITY_CALL', label: tr('Quality Call') },
  { value: 'MODULISTICA', label: tr('Modulistica aggiuntiva, IVA, GDPR') },
  { value: 'PIANO_PROVVIGIONALE', label: tr('Piani provvigionali') },
  { value: 'ESEMPI', label: tr('Esempi di compilazione') },
  { value: 'ALTRO', label: tr('Altro') }
];
/** Nome esteso di una categoria. */
export const CATEGORY_LABELS: Record<string, string> = Object.fromEntries(CATEGORIES.map((x) => [x.value, x.label]));

/** Fornitore per filtro e caricamento: dal catalogo fornitori e dai documenti già in archivio (D13, nessun elenco fisso). */
export interface SupplierOption { slug: string; label: string }

export interface ModulisticaItem {
  id: number;
  supplierLabel: string;
  supplierSlug: string | null;
  folderPath: string;
  fileName: string;
  category: string;
  fileType: string | null;
  sizeKb: number;
  updatedDate: string | null;
  createdDate: string | null;
  expiryDate: string | null;
  offerStatus: 'VALIDA' | 'IN_SCADENZA' | 'SCADUTA' | 'ND';
  /** Giorno in cui è stato ritirato; con `expired`, una CTE scaduta, dice perché sta nello Storico */
  removedDate: string | null;
  expired: boolean;
  /** Il file è salvato nel gestionale (si apre e si scarica da qui). */
  isLocal: boolean;
  hasThumb: boolean;
  boxUrl: string | null;
  fromPortal: boolean;
  origin: string | null;
  syncedAt: string;
}

export interface ModulisticaResponse {
  items: ModulisticaItem[];
  /** Quanti si possono usare e quanti sono nello Storico, senza filtri */
  counts: { available: number; history: number };
  suppliers?: SupplierOption[];
  summary: {
    total: number;
    valid: number;
    expiring30: number;
    bySupplier: Array<{ supplierLabel: string; supplierSlug: string | null; total: number; expiring30: number }>;
  };
  lastUpdate: string | null;
}

/** Prima pagina in piccolo, chiesta solo quando la riga si vede; senza miniatura l'icona del tipo di file. */
function Thumb({ it }: { it: ModulisticaItem }) {
  const [broken, setBroken] = useState(false);
  const Icon = /^(XLS|CSV)/i.test(it.fileType || '') ? FileSpreadsheet : FileText;
  return (
    <span className="shrink-0 w-11 h-14 rounded border border-line bg-white overflow-hidden flex items-center justify-center">
      {it.hasThumb && !broken
        ? <img src={`/api/modulistica/${it.id}/thumb?v=${encodeURIComponent(`${it.sizeKb}-${it.updatedDate || ''}`)}`} alt="" loading="lazy" onError={() => setBroken(true)} className="w-full h-full object-cover object-top" />
        : <Icon className="w-5 h-5 text-muted" aria-hidden="true" />}
    </span>
  );
}

/** Nome del documento con la miniatura; se il gestionale lo sa mostrare, un clic lo apre. */
export function DocumentCell({ it, onOpen }: { it: ModulisticaItem; onOpen: (it: ModulisticaItem) => void }) {
  const opens = it.isLocal && canPreview(it.fileName);
  const body = (
    <>
      <Thumb it={it} />
      <span className="min-w-0 md:min-w-44">
        <span className={`block font-medium wrap-anywhere ${opens ? 'text-brand-strong group-hover:underline' : 'text-slate-900'}`}>{it.fileName}</span>
        <span className="block text-xs text-muted">{it.folderPath || tr('Archivio')} · {it.fileType || 'FILE'}</span>
      </span>
    </>
  );
  return opens
    ? <button type="button" onClick={() => onOpen(it)} aria-label={tr('Apri {{originalName}}', { originalName: it.fileName })} className="group flex items-center gap-3 text-left cursor-pointer">{body}</button>
    : <span className="flex items-center gap-3">{body}</span>;
}

/** Perché un documento è nello Storico: ritirato, scaduto o tutti e due. */
export function HistoryReason({ it }: { it: ModulisticaItem }) {
  const badge = 'block w-fit px-2 py-0.5 rounded font-semibold';
  return (
    <span className="inline-flex flex-col gap-1">
      {it.removedDate && <span className={`${badge} bg-slate-200 text-slate-800`}>{tr('Ritirato il {{date}}', { date: fmtDate(it.removedDate) })}</span>}
      {it.expired && <span className={`${badge} bg-rose-100 text-rose-800`}>{tr('Scaduta il {{date}}', { date: fmtDate(it.expiryDate) })}</span>}
    </span>
  );
}

/** Stato di un'offerta secondo la sua scadenza. */
export function OfferStatus({ status }: { status: ModulisticaItem['offerStatus'] }) {
  return (
    <>
      {status === 'VALIDA' && <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold"><CheckCircle2 className="w-3 h-3" /> {tr('Valida')}</span>}
      {status === 'IN_SCADENZA' && <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold"><AlertTriangle className="w-3 h-3" /> {tr('In scadenza')}</span>}
      {status === 'SCADUTA' && <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-semibold"><XCircle className="w-3 h-3" /> {tr('Scaduta')}</span>}
      {status === 'ND' && <span className="text-muted">—</span>}
    </>
  );
}
