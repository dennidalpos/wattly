import { AlertTriangle, FileText } from 'lucide-react';
import { fmtDate } from '../../lib/format';
import { useDownload } from '../files/useDownload';
import { tr } from '../../i18n';

export interface RuleSourcesInfo {
  items: Array<{ file: string; docDate: string; readAt: string; documentId: number | null }>;
  newer: { documentId: number; file: string; date: string } | null;
}

function DocLink({ id, file }: { id: number | null; file: string }) {
  const download = useDownload();
  if (!id) return <span className="font-medium break-all">{file}</span>;
  return (
    <button type="button" onClick={() => void download(`/api/modulistica/${id}/download`, file)} title={tr('Scarica il documento')} className="font-medium text-brand underline break-all text-left cursor-pointer">
      {file}
    </button>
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
          <span>{tr('Fonte:')} <DocLink id={s.documentId} file={s.file} /> {tr('del {{date}} · regole controllate il {{read}}', { date: fmtDate(s.docDate), read: fmtDate(s.readAt) })}</span>
        </p>
      ))}
      {sources.newer && (
        <p role="status" className="flex items-start gap-1.5 p-2 rounded-md bg-amber-50 border border-amber-200 text-amber-900">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span><strong>{tr('Regole da ricontrollare')}</strong>: {tr('in Modulistica c\'è un documento più recente,')} <DocLink id={sources.newer.documentId} file={sources.newer.file} /> ({fmtDate(sources.newer.date)}).</span>
        </p>
      )}
    </div>
  );
}
