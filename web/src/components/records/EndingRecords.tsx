import { Link } from 'react-router-dom';
import { agencyPage } from '../../lib/affiliations';
import { fmtDate } from '../../lib/format';
import { tr } from '../../i18n';
import { localDay } from '@shared/local-day';
import { CardHeader, cardClass, ScrollBox } from '../ui';

export interface EndingRecordsData {
  mandates?: Array<{ id: number; label: string; userName: string | null; endDate: string }>;
  recordFiles?: Array<{ id: number; name: string; owner: string; kind: 'mandate' | 'agency' | 'supplier'; ownerId: number; expiryDate: string }>;
}

const PAGE = {
  mandate: () => '/fornitori/mandati',
  agency: (id: number) => `${agencyPage(`a:${id}`)}/documenti`,
  supplier: (id: number) => `/fornitori?fornitore=${id}`
};

/** Mandati che finiscono e loro documenti in scadenza: compare solo se ce ne sono. */
export function EndingRecords({ mandates = [], recordFiles = [] }: EndingRecordsData) {
  const rows = [
    ...mandates.map((m) => ({ key: `m${m.id}`, to: PAGE.mandate(), title: m.label, meta: [tr('Fine del mandato'), m.userName].filter(Boolean).join(' · '), date: m.endDate })),
    ...recordFiles.map((f) => ({ key: `f${f.id}`, to: PAGE[f.kind](f.ownerId), title: f.name, meta: tr('Documento di {{name}}', { name: f.owner }), date: f.expiryDate }))
  ].sort((a, b) => a.date.localeCompare(b.date));
  if (rows.length === 0) return null;
  const today = localDay();
  return (
    <section className={`${cardClass} overflow-hidden`}>
      <CardHeader title={tr('Mandati e documenti in scadenza')} count={rows.length} />
      <ScrollBox className="divide-y divide-line">
        {rows.map((r) => (
          <Link key={r.key} to={r.to} className="px-4 py-2 flex items-center justify-between gap-3 text-xs hover:bg-slate-50 focus-ring-inset">
            <span className="min-w-0">
              <span className="block font-medium text-slate-900 truncate">{r.title}</span>
              <span className="block text-muted truncate">{r.meta}</span>
            </span>
            <span className={`shrink-0 tabular-nums ${r.date < today ? 'font-medium text-rose-700' : 'text-slate-700'}`}>{r.date < today ? tr('scaduto il {{date}}', { date: fmtDate(r.date) }) : fmtDate(r.date)}</span>
          </Link>
        ))}
      </ScrollBox>
    </section>
  );
}
