import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FilePreview } from '../../components/files/FilePreview';
import { buttonClass, CardHeader, cardClass, DataTable, DateText, EmptyState, LoadError, PageSkeleton, Stat, StatRow, useDataTable, type DataColumn } from '../../components/ui';
import { CATEGORY_LABELS, DocumentCell, OfferStatus, type ModulisticaItem, type ModulisticaResponse } from '../modulistica/shared';
import type { Agency } from '../mandates/data';
import { AgencyFiles } from './AgencyDetails';
import { useLoaded, type AffiliationRow } from './data';
import { useFollow } from './shared';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

type Col = 'supplier' | 'category' | 'file' | 'expiry' | 'status';

/** Documenti dell'agenzia, poi CTE e moduli: quelli del suo portale e quelli caricati a mano dei suoi fornitori. */
export function DocumentsTab({ a, agency }: { a: AffiliationRow; agency?: Agency }) {
  const { data, error, load } = useLoaded<ModulisticaResponse>('/api/modulistica', a.key);
  const follow = useFollow(a.key);
  const { hasPortals } = usePortal();
  const [preview, setPreview] = useState<ModulisticaItem | null>(null);
  const rows = useMemo(() => data?.items || [], [data]);
  const columns = useMemo<DataColumn<ModulisticaItem, Col>[]>(() => [
    { key: 'supplier', label: tr('Fornitore'), className: 'font-semibold text-slate-800', sortValue: (it) => it.supplierLabel, render: (it) => it.supplierLabel },
    { key: 'category', label: tr('Categoria'), sortValue: (it) => it.category, render: (it) => CATEGORY_LABELS[it.category] || it.category },
    { key: 'file', label: tr('Documento'), required: true, primary: true, sortValue: (it) => it.fileName, render: (it) => <DocumentCell it={it} onOpen={setPreview} /> },
    { key: 'expiry', label: tr('Scadenza'), className: 'whitespace-nowrap', sortValue: (it) => it.expiryDate || '9999-12-31', render: (it) => <DateText value={it.expiryDate} relative warnDays={30} /> },
    { key: 'status', label: tr('Stato'), className: 'whitespace-nowrap', sortValue: (it) => it.offerStatus, render: (it) => <OfferStatus status={it.offerStatus} /> }
  ], []);
  const table = useDataTable({ rows, columns, rowKey: (it) => it.id, defaultSort: { key: 'supplier' } });
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <PageSkeleton />;
  const { valid, expiring30, total } = data.summary;
  return (
    <div className="space-y-4">
      <AgencyFiles agency={agency} />
      {total > 0 && (
        <StatRow>
          <Stat label={tr('CTE valide')} value={valid} />
          <Stat label={tr('In scadenza entro 30 giorni')} value={expiring30} alert={expiring30 > 0 && 'amber'} />
        </StatRow>
      )}
      <section className={`${cardClass} overflow-hidden`}>
        <CardHeader title={tr('Documenti e CTE')} count={total} actions={<Link to="/offerte?supplier=" onClick={follow} className={buttonClass('secondary', 'sm')}>{tr('Apri Documenti e CTE')}</Link>} />
        <DataTable table={table} caption={tr('Documenti e CTE')}
          empty={<EmptyState title={tr('Nessun documento')} description={a.kind !== 'agenzia' ? tr('Compaiono qui quelli caricati a mano dei fornitori con un mandato diretto.') : hasPortals ? tr('Compaiono qui quelli del suo portale e quelli caricati a mano dei suoi fornitori.') : tr('Compaiono qui quelli caricati a mano dei suoi fornitori.')} />} />
      </section>
      {preview && (() => {
        const localRows = table.rows.filter((it) => it.isLocal);
        const idx = localRows.findIndex((it) => it.id === preview.id);
        const hasList = localRows.length > 1 && idx >= 0;
        return (
          <FilePreview
            name={preview.fileName}
            viewUrl={`/api/modulistica/${preview.id}/view`}
            downloadUrl={`/api/modulistica/${preview.id}/download`}
            originalUrl={preview.boxUrl}
            onPrev={hasList && idx > 0 ? () => setPreview(localRows[idx - 1]) : undefined}
            onNext={hasList && idx < localRows.length - 1 ? () => setPreview(localRows[idx + 1]) : undefined}
            positionLabel={hasList ? `${idx + 1} / ${localRows.length}` : undefined}
            onClose={() => setPreview(null)}
          />
        );
      })()}
    </div>
  );
}
