import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { RuleSources, type RuleSourcesInfo } from './RuleSources';
import { tr } from '../i18n';

export interface RuleReport {
  status: 'OK' | 'WARNING' | 'BLOCKED';
  blockers: Array<{ code: string; title: string; detail: string }>;
  warnings: Array<{ code: string; title: string; detail: string }>;
  info: Array<{ code: string; title: string; detail: string }>;
  requiredDocuments: Array<{ label: string; present: boolean; note?: string }>;
}

export function RuleChecklistPanel({ report, supplierName, sources }: { report: RuleReport | null; supplierName?: string; /** Da dove vengono le regole: omettere se già in pagina. */ sources?: RuleSourcesInfo | null }) {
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
        ? tr('ATTENZIONE {{supplierName}} ({{n}} avvisi)', { supplierName: supplierName || '', n: report.warnings.length })
        : tr('CONFORME ALLE REGOLE {{supplierName}}', { supplierName: supplierName || '' });

  return (
    <div className="rounded-lg border border-line bg-white overflow-hidden">
      <div className={`px-3.5 py-2.5 border-b flex items-center gap-2 font-bold text-sm ${headerCls}`}>
        {report.status === 'BLOCKED' ? <AlertCircle className="w-4 h-4 shrink-0" /> :
          report.status === 'WARNING' ? <AlertTriangle className="w-4 h-4 shrink-0" /> :
            <CheckCircle2 className="w-4 h-4 shrink-0" />}
        <span>{headerLabel}</span>
      </div>

      <div className="p-3.5 space-y-3 text-xs">
        {report.blockers.map((b, i) => (
          <div key={i} className="flex gap-2 p-2 rounded bg-rose-50 border border-rose-200 text-rose-900">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">{b.title}</div>
              <div className="text-rose-700">{b.detail}</div>
            </div>
          </div>
        ))}

        {report.warnings.map((w, i) => (
          <div key={i} className="flex gap-2 p-2 rounded bg-amber-50 border border-amber-200 text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">{w.title}</div>
              <div className="text-amber-700">{w.detail}</div>
            </div>
          </div>
        ))}

        {report.requiredDocuments.length > 0 && (
          <div>
            <div className="font-bold text-slate-700 mb-1.5 uppercase tracking-wide text-xs">{tr('Checklist Documenti')}</div>
            <div className="space-y-1">
              {report.requiredDocuments.map((d, i) => (
                <div key={i} className="flex items-start gap-2">
                  <span className={`mt-0.5 w-2 h-2 rounded-full shrink-0 ${d.present ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                  <div>
                    <span className={d.present ? 'text-slate-800 font-medium' : 'text-rose-800 font-semibold'}>{d.label}</span>
                    {d.note && <span className="text-muted ml-1">— {d.note}</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {report.info.map((inf, i) => (
          <div key={i} className="flex gap-2 p-2 rounded bg-sky-50 border border-sky-200 text-brand-strong">
            <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">{inf.title}</div>
              <div className="text-brand">{inf.detail}</div>
            </div>
          </div>
        ))}
        {sources && <div className="pt-2 border-t border-line"><RuleSources sources={sources} /></div>}
      </div>
    </div>
  );
}
