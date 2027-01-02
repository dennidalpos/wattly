import { AlertCircle, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { RuleSources, type RuleSourcesInfo } from './RuleSources';
import { Notice } from '../ui';
import { rulesOfText, type RulesOf } from '../../lib/affiliations';
import { tr } from '../../i18n';

export interface RuleReport {
  status: 'OK' | 'WARNING' | 'BLOCKED';
  blockers: Array<{ code: string; title: string; detail: string }>;
  warnings: Array<{ code: string; title: string; detail: string }>;
  info: Array<{ code: string; title: string; detail: string }>;
  requiredDocuments: Array<{ label: string; present: boolean; note?: string }>;
}

export function RuleChecklistPanel({ report, supplierName, rulesOf, sources }: { report: RuleReport | null; supplierName?: string; /** Di quale affiliazione sono le regole usate */ rulesOf?: RulesOf | null; /** Da dove vengono le regole: omettere se già in pagina. */ sources?: RuleSourcesInfo | null }) {
  if (!report) return null;

  const headerCls =
    report.status === 'BLOCKED'
      ? 'bg-rose-50 border-rose-300 text-rose-900'
      : report.status === 'WARNING'
        ? 'bg-amber-50 border-amber-300 text-amber-900'
        : 'bg-emerald-50 border-emerald-300 text-emerald-900';

  const headerLabel =
    report.status === 'BLOCKED'
      ? tr('BLOCCO REGOLE {{supplierName}} ({{n}} criticità)', { supplierName: supplierName || '', n: report.blockers.length })
      : report.status === 'WARNING'
        ? tr(report.warnings.length === 1 ? 'ATTENZIONE {{supplierName}} (1 avviso)' : 'ATTENZIONE {{supplierName}} ({{n}} avvisi)', { supplierName: supplierName || '', n: report.warnings.length })
        : tr('CONFORME ALLE REGOLE {{supplierName}}', { supplierName: supplierName || '' });

  return (
    <div className="rounded-md border border-line bg-white overflow-hidden">
      <div className={`px-3.5 py-2.5 border-b flex items-center gap-2 font-semibold text-sm ${headerCls}`}>
        {report.status === 'BLOCKED' ? <AlertCircle className="w-4 h-4 shrink-0" /> :
          report.status === 'WARNING' ? <AlertTriangle className="w-4 h-4 shrink-0" /> :
            <CheckCircle2 className="w-4 h-4 shrink-0" />}
        <span>{headerLabel}</span>
      </div>

      <div className="p-3.5 space-y-3 text-xs">
        {rulesOfText(rulesOf) && <p className="font-semibold text-slate-900">{rulesOfText(rulesOf)}</p>}
        {report.blockers.map((b, i) => (
          <Notice key={i} role="note" tone="error" title={b.title}>{b.detail}</Notice>
        ))}

        {report.warnings.map((w, i) => (
          <Notice key={i} tone="warning" title={w.title}>{w.detail}</Notice>
        ))}

        {report.requiredDocuments.length > 0 && (
          <div>
            <div className="font-semibold text-slate-900 mb-1.5 text-xs">{tr('Documenti da raccogliere')}</div>
            <div className="space-y-1">
              {report.requiredDocuments.map((d, i) => (
                <div key={i} className="flex items-start gap-2">
                  <span className={`mt-0.5 w-2 h-2 rounded-full shrink-0 ${d.present ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                  <div>
                    <span className={d.present ? 'text-slate-800 font-medium' : 'text-rose-800 font-medium'}>{d.label}</span>
                    {d.note && <span className="text-muted ml-1">— {d.note}</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {report.info.map((inf, i) => (
          <Notice key={i} tone="info" title={inf.title}>{inf.detail}</Notice>
        ))}
        {sources && <div className="pt-2 border-t border-line"><RuleSources sources={sources} /></div>}
      </div>
    </div>
  );
}
