import { useState } from 'react';
import { FileText } from 'lucide-react';
import { fmtDate } from '../../lib/format';
import { Notice } from '../ui';
import { FilePreview } from '../files/FilePreview';
import { tr } from '../../i18n';

/** Regole o zone da ricontrollare: è arrivato un documento più recente, o quello delle zone è stato ritirato. */
export const toRecheck = (s: RuleSourcesInfo): boolean => s.newer !== null || s.withdrawnZones.length > 0;

export interface RuleSourcesInfo {
  items: Array<{ file: string; docDate: string; readAt: string; documentId: number | null; removedDate: string | null }>;
  newer: { documentId: number; file: string; date: string } | null;
  /** Tabelle di comuni e REMI di un documento ritirato e non sostituito */
  withdrawnZones: Array<{ documentId: number; file: string; date: string }>;
}

function DocLink({ id, file }: { id: number | null; file: string }) {
  const [open, setOpen] = useState(false);
  if (!id) return <span className="font-medium break-all">{file}</span>;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title={tr('Apri anteprima del documento')} className="font-medium text-brand underline break-all text-left cursor-pointer">
        {file}
      </button>
      {open && (
        <FilePreview
          name={file}
          viewUrl={`/api/modulistica/${id}/view`}
          downloadUrl={`/api/modulistica/${id}/download`}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** Da quale documento vengono le regole di un fornitore e di quando sono; avvisa se ne è arrivato uno più recente. */
export function RuleSources({ sources }: { sources: RuleSourcesInfo }) {
  return (
    <div className="space-y-2 text-xs">
      {sources.items.length === 0 && (
        <p className="flex items-start gap-1.5 text-muted"><FileText className="w-4 h-4 shrink-0" aria-hidden="true" /> {tr('Fonte non indicata: controlla queste regole con il fornitore prima di usarle.')}</p>
      )}
      {sources.items.map((s) => (
        <p key={s.file} className="flex items-start gap-1.5 text-slate-700">
          <FileText className="w-4 h-4 shrink-0 text-muted" aria-hidden="true" />
          <span>{tr('Fonte:')} <DocLink id={s.documentId} file={s.file} /> {tr('del {{date}} · regole controllate il {{read}}', { date: fmtDate(s.docDate), read: fmtDate(s.readAt) })}{s.removedDate && ` · ${tr('ritirato il {{date}}', { date: fmtDate(s.removedDate) })}`}</span>
        </p>
      ))}
      {sources.newer && (
        <Notice tone="warning" role="status" title={tr('Regole da ricontrollare')}>
          {tr('In Documenti e CTE c\'è un documento più recente,')} <DocLink id={sources.newer.documentId} file={sources.newer.file} /> ({fmtDate(sources.newer.date)}).
        </Notice>
      )}
      {sources.withdrawnZones.length > 0 && (
        <Notice tone="warning" role="status" title={tr('Comuni e REMI da ricontrollare')}>
          {tr('Il fornitore ha ritirato il documento da cui vengono. Per ora Wattly usa ancora queste zone: controllale con lui.')}
          {sources.withdrawnZones.map((z) => <span key={z.file} className="block"><DocLink id={z.documentId} file={z.file} /> · {tr('ritirato il {{date}}', { date: fmtDate(z.date) })}</span>)}
        </Notice>
      )}
    </div>
  );
}
