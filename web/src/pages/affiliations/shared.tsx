import { Link } from 'react-router-dom';
import { originDetail, originName, useScope } from '../../context/ScopeContext';
import { useFromHere } from '../../context/NavigationTrailContext';
import { Stat, StatRow, type DataColumn } from '../../components/ui';
import { agencyPage } from '../../lib/affiliations';
import { fmtDate, fmtEuro } from '../../lib/format';
import { tr } from '../../i18n';
import type { AffiliationRow, CommissionFigure, Figures } from './data';

const countRows = (n: number) => (n === 1 ? tr('1 riga') : tr('{{n}} righe', { n }));

/** Per i collegamenti alle pagine filtrate dalla barra in alto: se lì è scelta un'altra affiliazione passa a questa, altrimenti si vedrebbero i dati dell'altra. */
export function useFollow(key: string): () => void {
  const { scope, choose } = useScope();
  return () => { if (scope && scope !== key) void choose(key); };
}

/** Le cifre di un'affiliazione, o di tutte. */
export function FiguresRow({ figures: f }: { figures: Figures }) {
  return (
    <StatRow>
      <Stat label={tr('Pratiche')} value={f.contracts} />
      <Stat label={tr('Pagate (totale)')} value={fmtEuro(f.paid.amount)} detail={countRows(f.paid.rows)} />
      <Stat label={tr('Da fatturare')} value={fmtEuro(f.toInvoice.amount)} detail={countRows(f.toInvoice.rows)} />
      <Stat label={tr('In lavorazione (attese)')} value={fmtEuro(f.inProgress.amount)} detail={countRows(f.inProgress.rows)} />
      <Stat label={tr('Perse per KO')} value={fmtEuro(f.ko.amount)} detail={countRows(f.ko.rows)} alert={f.ko.amount > 0 && 'red'} />
      <Stat label={tr('Storni')} value={fmtEuro(f.reversed.amount)} alert={f.reversed.amount > 0 && 'red'}
        detail={<>{countRows(f.reversed.rows)}{f.reversed.last && <> · {tr('ultimo il {{date}}', { date: fmtDate(f.reversed.last) })}</>}</>} />
    </StatRow>
  );
}

const money = (f: CommissionFigure) => <><div>{fmtEuro(f.amount)}</div><div className="text-xs font-normal text-muted">{countRows(f.rows)}</div></>;
/** Le cifre di una riga, una per colonna: in Fornitori e agenzie → Agenzie e in Provvigioni → Riepilogo. */
export const FIGURE_COLUMNS: DataColumn<{ figures: Figures }, 'contracts' | 'paid' | 'toInvoice' | 'inProgress' | 'ko' | 'reversed'>[] = [
  { key: 'contracts', label: tr('Pratiche'), align: 'right', className: 'tabular-nums', sortValue: (a) => a.figures.contracts, render: (a) => a.figures.contracts },
  { key: 'paid', label: tr('Pagate'), align: 'right', className: 'tabular-nums whitespace-nowrap', sortValue: (a) => a.figures.paid.amount, render: (a) => money(a.figures.paid) },
  { key: 'toInvoice', label: tr('Da fatturare'), align: 'right', className: 'tabular-nums whitespace-nowrap', sortValue: (a) => a.figures.toInvoice.amount, render: (a) => money(a.figures.toInvoice) },
  { key: 'inProgress', label: tr('In lavorazione'), align: 'right', className: 'tabular-nums whitespace-nowrap', sortValue: (a) => a.figures.inProgress.amount, render: (a) => money(a.figures.inProgress) },
  { key: 'ko', label: 'KO', align: 'right', className: 'tabular-nums whitespace-nowrap', sortValue: (a) => a.figures.ko.amount, render: (a) => money(a.figures.ko) },
  {
    key: 'reversed', label: tr('Storni'), align: 'right', className: 'tabular-nums whitespace-nowrap', sortValue: (a) => a.figures.reversed.amount,
    render: (a) => <>{money(a.figures.reversed)}{a.figures.reversed.last && <div className="text-xs font-normal text-muted">{fmtDate(a.figures.reversed.last)}</div>}</>
  }
];

function AffiliationLink({ a }: { a: AffiliationRow }) {
  const fromHere = useFromHere();
  return <><Link to={agencyPage(a.key)} state={fromHere()} className="font-semibold text-brand hover:underline wrap-anywhere max-md:inline-block max-md:py-1">{originName(a)}</Link><div className="text-xs text-muted wrap-anywhere">{originDetail(a)}</div></>;
}

/** Nome di un'affiliazione, con il collegamento alla sua pagina. */
export const AFFILIATION_NAME: DataColumn<AffiliationRow, 'name'> = {
  key: 'name', label: tr('Agenzia'), primary: true, required: true, className: 'min-w-40', sortValue: originName,
  render: (a) => <AffiliationLink a={a} />
};
