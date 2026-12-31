import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, CardHeader, cardClass, DataTable, TableExport, EmptyState, IconButton, LoadError, PageSkeleton, useDataTable, type DataColumn } from '../../components/ui';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { channelLabel } from '../../components/records/StatusBadge';
import { originDetail, originName, type ScopeChoice } from '../../context/ScopeContext';
import { useFromHere } from '../../context/NavigationTrailContext';
import { agencyPage } from '../../lib/affiliations';
import { tr } from '../../i18n';
import { useLoaded, type Figures } from '../affiliations/data';
import { FIGURE_COLUMNS } from '../affiliations/shared';

interface SupplierPart { name: string; figures: Figures }
/** `id` null: pratiche e righe del portale senza un mandato dell'agente. */
interface MandatePart { id: number | null; label: string | null; userName: string | null; agentCode: string | null; figures: Figures; suppliers: SupplierPart[] }
interface Summary { affiliations: Array<ScopeChoice & { figures: Figures; mandates: MandatePart[] }> }

interface Row { key: string; level: 0 | 1 | 2; name: string; detail: string; to?: string; figures: Figures; parts: Row[] }

const byAmount = (a: Row, b: Row) => b.figures.paid.amount - a.figures.paid.amount || b.figures.contracts - a.figures.contracts || a.name.localeCompare(b.name, 'it');
const suppliersOf = (m: MandatePart, key: string, level: 1 | 2): Row[] => m.suppliers
  .map((s): Row => ({ key: `${key}/${s.name}`, level, name: s.name || tr('Fornitore non indicato'), detail: '', figures: s.figures, parts: [] })).sort(byAmount);

/** Agenzie, con dentro i mandati e i fornitori. Il mandato non si scrive quando non c'è niente da distinguere: un'unica parte senza mandato. */
function rowsOf(data: Summary): Row[] {
  return data.affiliations.map((a): Row => {
    const mandate = (m: MandatePart): Row => {
      const key = `${a.key}/${m.id ?? 'none'}`;
      const suppliers = suppliersOf(m, key, 2);
      const name = m.id === null ? tr('Senza mandato') : a.kind === 'diretto' ? channelLabel(m.label) : tr('Mandato di {{name}}', { name: m.userName || '—' });
      return {
        key, level: 1, name, figures: m.figures,
        detail: m.id === null ? tr('Nessun mandato dell\'agente per queste righe') : [a.kind === 'diretto' && m.userName, m.agentCode].filter(Boolean).join(' · '),
        // Un mandato diretto è di un fornitore solo: aprirlo ripeterebbe la stessa riga
        parts: a.kind === 'diretto' && suppliers.length === 1 ? [] : suppliers
      };
    };
    const parts = a.mandates.length === 1 && a.mandates[0].id === null ? suppliersOf(a.mandates[0], a.key, 1) : a.mandates.map(mandate).sort(byAmount);
    return { key: a.key, level: 0, name: originName(a), detail: originDetail(a), to: agencyPage(a.key), figures: a.figures, parts };
  }).sort(byAmount);
}

/** Senza ordinamento: riordinate, le righe uscirebbero da sotto la loro agenzia. */
const FIGURES = FIGURE_COLUMNS.map(({ sortValue: _sortValue, ...c }) => c);
const INDENT = ['', 'pl-6', 'pl-12'];

/** In Provvigioni → Riepilogo: le cifre dei totali divise per agenzia, mandato e fornitore. Ogni riga è la somma di quelle che contiene. */
export function AgencyBreakdown() {
  const { data, error, load } = useLoaded<Summary>('/api/dashboard', 'all');
  const fromHere = useFromHere();
  // Le agenzie nascono aperte sui mandati, i mandati chiusi: si ricorda solo ciò che è stato cambiato
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  const tree = useMemo(() => (data ? rowsOf(data) : []), [data]);
  const inside = useMemo(() => tree.flatMap((a) => [a, ...a.parts]).filter((r) => r.parts.length > 0), [tree]);
  const isOpen = (r: Row) => (r.level === 0) !== changed.has(r.key);
  const allOpen = inside.every(isOpen);
  const showAll = (open: boolean) => setChanged(new Set(inside.filter((r) => (r.level === 0) !== open).map((r) => r.key)));
  const flat = (list: Row[]): Row[] => list.flatMap((r) => [r, ...(isOpen(r) ? flat(r.parts) : [])]);

  const columns: DataColumn<Row, 'part' | (typeof FIGURE_COLUMNS)[number]['key']>[] = [
    {
      key: 'part', label: tr('Agenzia, mandato, fornitore'), primary: true, required: true, className: 'min-w-56',
      render: (r) => (
        <div className={`flex items-start gap-1 ${INDENT[r.level]}`}>
          {r.parts.length > 0
            ? (
              <IconButton className="-my-1" aria-expanded={isOpen(r)} label={isOpen(r) ? tr('Chiudi {{name}}', { name: r.name }) : tr('Apri {{name}}', { name: r.name })}
                onClick={() => setChanged((s) => { const n = new Set(s); if (!n.delete(r.key)) n.add(r.key); return n; })}>
                <ChevronRight className={`w-4 h-4 transition-transform ${isOpen(r) ? 'rotate-90' : ''}`} aria-hidden="true" />
              </IconButton>
            )
            : <span className="w-7 shrink-0" />}
          <div className="min-w-0 wrap-anywhere">
            {r.to ? <Link to={r.to} state={fromHere()} className="font-semibold text-brand hover:underline max-md:inline-block max-md:py-1">{r.name}</Link> : <span className={r.level === 1 ? 'font-medium text-slate-800' : 'text-slate-700'}>{r.name}</span>}
            {r.detail && <div className="text-xs text-muted">{r.detail}</div>}
          </div>
        </div>
      )
    },
    ...FIGURES
  ];
  const table = useDataTable({ rows: flat(tree), columns, rowKey: (r) => r.key, persistKey: 'commissions-summary' });

  if (error && !data) return <LoadError message={error} onRetry={load} />;
  if (!data) return <PageSkeleton />;
  return (
      <section className={`${cardClass} overflow-hidden`}>
        <CardHeader title={tr('Per agenzia, mandato e fornitore')}
          info={tr('Le stesse cifre dei totali. Ogni riga è la somma di quelle che contiene.')}
          actions={tree.length > 0 && (
            <>
              {inside.length > 0 && <Button onClick={() => showAll(!allOpen)}>{allOpen ? tr('Chiudi tutto') : tr('Apri tutto')}</Button>}
              <ColumnPicker cols={table.cols} /><TableExport table={table} name={tr('Riepilogo provvigioni')} />
            </>
          )} />
        <DataTable table={table} scroll={false} selectable={false} caption={tr('Per agenzia, mandato e fornitore')} rowClassName={(r) => (r.level === 0 ? 'bg-slate-50' : '')}
          empty={<EmptyState title={tr('Ancora nessuna provvigione')} description={tr('Arrivano dalle pratiche e dai mandati che inserisci.')} />} />
      </section>
  );
}
