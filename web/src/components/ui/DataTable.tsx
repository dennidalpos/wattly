import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { SortableTh, useTableSort, type SortDir } from './SortableTh';
import { useColumns, type ColumnDef } from './ColumnPicker';
import { Button, buttonClass } from './Button';
import { Skeleton } from './Feedback';
import { Select } from './Field';
import { tr } from '../../i18n';
import { useUiPrefs } from '../../lib/ui-prefs';
import { SCROLL_BOX_TABLE } from './ScrollBox';
import { TableExport } from './TableExport';

/**
 * Tabella unica del gestionale (lotto v13, D10).
 *
 *   const columns = useMemo<DataColumn<Riga, 'nome' | 'stato'>[]>(() => [...], []);
 *   const table = useDataTable({ rows, columns, rowKey: (r) => r.id, persistKey: 'pagina', defaultSort: { key: 'nome' } });
 *   <ColumnPicker cols={table.cols} />          // dove serve, solo con persistKey
 *   <DataTable table={table} loading={...} empty={<EmptyState …/>} selection={…} rowActions={…} />
 *
 * - ordinamento cliccando le intestazioni (colonne con `sortValue`), ricordato per l'utente se c'è `persistKey`;
 * - colonne scelte e riordinate dall'utente (pulsante Colonne) se c'è `persistKey`;
 * - righe grigie animate durante il caricamento, stato vuoto, selezione con "tutte le visualizzate";
 * - sotto i 768 px le righe diventano schede (titolo = colonna `primary`, le altre come etichetta: valore).
 * - nelle schede un menu "Ordina per" (con il verso) sostituisce le intestazioni cliccabili (5T.2).
 * - elenchi lunghi: 50 righe alla volta (o quante scelte in Preferenze), con "Mostra altre" e "Mostra tutte";
 * - su schermi larghi la tabella sta in un riquadro alto quanto lo schermo, con scorrimento interno e intestazione fissa
 *   (Preferenze → "Riquadri a scorrimento"; `scroll={false}` per le tabelle piccole).
 * - tabella più larga del riquadro: la colonna delle azioni resta fissa a destra, così Modifica si raggiunge senza scorrere.
 * - ogni riga ha la sua casella di selezione (salvo `selectable={false}`): le scelte si possono esportare ("Esporta selezionati") e, dove la pagina
 *   passa `bulkActions`, usare per un'azione sola su più righe. Una pagina con una selezione sua (`selection`) la mantiene com'è.
 * Le chiavi `persistKey` già usate prima del lotto v13 sono state mantenute: le scelte salvate restano valide.
 */
export interface DataColumn<T, K extends string = string> {
  key: K;
  label: string;
  render: (row: T) => React.ReactNode;
  /** Valore per l'ordinamento: senza, la colonna non è ordinabile. */
  sortValue?: (row: T) => string | number | boolean | null | undefined;
  /** Classi della cella (allineamento, larghezza, testo). */
  className?: string;
  align?: 'left' | 'right' | 'center';
  /** Visibile di default (true se omesso). */
  defaultVisible?: boolean;
  /** Non nascondibile dall'utente. */
  required?: boolean;
  /** Titolo della scheda su telefono (se nessuna colonna lo è, vale la prima visibile). */
  primary?: boolean;
  /** Non mostrare nella scheda su telefono (es. dati già nel titolo). */
  hideOnCard?: boolean;
  /**
   * Posto nella scheda su telefono, per i valori che si capiscono da soli (l'etichetta resta ai lettori di schermo):
   * `aside` a destra del titolo, `inline` di seguito sulla stessa riga, `line` su una riga propria. Senza: etichetta e valore.
   */
  card?: 'aside' | 'inline' | 'line';
}

type RowId = string | number;

/** true se il contenuto del riquadro è più largo del riquadro (si ricalcola quando cambiano le misure). */
function useOverflowsX(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const box = ref.current;
    if (!enabled || !box) { setWide(false); return; }
    const measure = () => setWide(box.scrollWidth > box.clientWidth + 1);
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    if (box.firstElementChild) ro.observe(box.firstElementChild);
    measure();
    return () => ro.disconnect();
  }, [enabled]);
  return { ref, wide };
}

const NARROW_QUERY = '(max-width: 767px)';

/** true sotto i 768 px (telefono): la tabella si mostra come schede. Una sola vista nel DOM, niente doppioni. */
export function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(NARROW_QUERY);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    on();
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

export function useDataTable<T, K extends string>(opts: {
  rows: T[];
  columns: DataColumn<T, K>[];
  rowKey: (row: T) => RowId;
  /** Chiave per ricordare colonne e ordinamento dell'utente; senza, niente scelta colonne. */
  persistKey?: string;
  /** Chiave diversa solo per l'ordinamento (tabelle che già la usavano). */
  sortPersistKey?: string;
  defaultSort?: { key: K; dir?: SortDir };
}) {
  const { rows, columns, rowKey, persistKey } = opts;
  const defs = useMemo<ColumnDef<K>[]>(
    () => columns.map((c) => ({ key: c.key, label: c.label, defaultVisible: c.defaultVisible, required: c.required })),
    [columns]
  );
  const cols = useColumns<K>(persistKey || '_senza_preferenze', defs);
  const visibleKeys: K[] = persistKey ? cols.visible : columns.filter((c) => c.defaultVisible !== false).map((c) => c.key);

  const accessors = useMemo(() => {
    const acc = {} as Record<K, (row: T) => string | number | boolean | null | undefined>;
    for (const c of columns) if (c.sortValue) acc[c.key] = c.sortValue;
    return acc;
  }, [columns]);
  const firstSortable = columns.find((c) => c.sortValue)?.key ?? columns[0]?.key;
  const defaultKey = (opts.defaultSort?.key ?? firstSortable) as K;
  const { sort, toggleSort, setSort, sorted } = useTableSort<T, K>(
    rows,
    accessors,
    defaultKey,
    opts.defaultSort?.dir ?? 'asc',
    opts.sortPersistKey ?? persistKey
  );

  const byKey = useMemo(() => new Map(columns.map((c) => [c.key, c] as const)), [columns]);
  const visible = visibleKeys.map((k) => byKey.get(k)).filter(Boolean) as DataColumn<T, K>[];
  const sortable = columns.filter((c) => c.sortValue);
  // Selezione delle righe: resta in piedi solo ciò che c'è ancora (un filtro o un ricaricamento tolgono righe)
  const [picked, setPicked] = useState<Set<RowId>>(new Set());
  const selected = useMemo(() => {
    if (picked.size === 0) return picked;
    const present = new Set(sorted.map(rowKey));
    return [...picked].every((id) => present.has(id)) ? picked : new Set([...picked].filter((id) => present.has(id)));
  }, [picked, sorted, rowKey]);
  return { rows: sorted, visible, sortable, cols, sort, toggleSort, setSort, rowKey, hasPicker: Boolean(persistKey), selected, setSelected: setPicked };
}

export type DataTableState<T, K extends string> = ReturnType<typeof useDataTable<T, K>>;

export interface DataTableSelection<T> {
  selected: Set<RowId>;
  onChange: (next: Set<RowId>) => void;
  /** Testo per i lettori di schermo, es. (r) => `Seleziona ${r.nome}`. */
  label?: (row: T) => string;
}

const ALIGN: Record<string, string> = { left: 'text-left', right: 'text-right', center: 'text-center' };

/* Casella di selezione in tabella: un'area da cliccare di almeno 24 px che resta dentro la cella. In un'etichetta in linea il
   padding verticale non sposta nulla e i margini negativi annullano quello ai lati. Nelle schede la casella è già di 24 px. */
const CHECK_AREA = 'cursor-pointer py-1.5 pl-1.75 -ml-1.75 pr-1 -mr-1';

export function DataTable<T, K extends string>({
  table,
  loading = false,
  empty,
  selection: ownSelection,
  selectable = true,
  bulkActions,
  exportName,
  rowActions,
  actionsLabel = tr('Azioni'),
  rowClassName,
  onRowClick,
  caption,
  cards = true,
  numbered = true,
  maxHeightClass,
  scroll = true,
  className = ''
}: {
  table: DataTableState<T, K>;
  loading?: boolean;
  /** Contenuto quando non ci sono righe (es. <EmptyState/>). */
  empty?: React.ReactNode;
  selection?: DataTableSelection<T>;
  /** false: niente caselle di selezione (elenchi gerarchici o di sola lettura). */
  selectable?: boolean;
  /** Azioni sulle righe selezionate, accanto a "Esporta selezionati". `clear` toglie la selezione. */
  bulkActions?: (rows: T[], clear: () => void) => React.ReactNode;
  /** Nome dell'elenco nei file esportati (default: la descrizione della tabella). */
  exportName?: string;
  rowActions?: (row: T) => React.ReactNode;
  actionsLabel?: string;
  rowClassName?: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** Descrizione della tabella per i lettori di schermo. */
  caption?: string;
  /** false per tenere la tabella anche su telefono (tabelle molto piccole). */
  cards?: boolean;
  /** Numerazione progressiva delle righe (#1, #2, …). Default: true. */
  numbered?: boolean;
  /** Altezza massima con scorrimento interno e intestazione fissa (es. 'max-h-[70vh]'). */
  maxHeightClass?: string;
  /** false: niente riquadro a scorrimento interno anche se l'utente lo preferisce (tabelle di poche righe). */
  scroll?: boolean;
  className?: string;
}) {
  const { rows: allRows, visible, sortable, sort, toggleSort, setSort, rowKey } = table;
  // Righe mostrate all'inizio e aggiunte ogni volta: gli elenchi lunghi restano veloci e scorribili
  const { pageSize, scrollBoxes, rowNumbers } = useUiPrefs();
  const [limit, setLimit] = useState(pageSize);
  useEffect(() => { setLimit(pageSize); }, [pageSize]);
  const rows = allRows.length > limit ? allRows.slice(0, limit) : allRows;
  const narrow = useIsNarrow();
  const { ref: boxRef, wide } = useOverflowsX(Boolean(rowActions) && !(cards && narrow));
  const internal = !ownSelection && selectable && allRows.length > 0;
  const selection: DataTableSelection<T> | undefined = ownSelection ?? (internal ? { selected: table.selected, onChange: (s) => table.setSelected(s) } : undefined);
  const showNumbers = numbered && rowNumbers;
  const chosen = internal ? allRows.filter((r) => table.selected.has(rowKey(r))) : [];
  const clearChosen = () => table.setSelected(new Set());
  const boxClass = maxHeightClass || (scroll && scrollBoxes ? SCROLL_BOX_TABLE : '');
  const selectionBar = () => chosen.length > 0 && (
    <div className={`${boxClass ? 'relative' : 'sticky top-under-bar'} z-20 flex flex-wrap items-center gap-2 px-3 py-2 border-b border-brand bg-sky-50/90 text-xs`} role="region" aria-label={tr('Righe selezionate')}>
      <span className="font-semibold text-brand-strong" role="status">{chosen.length === 1 ? tr('1 riga selezionata') : tr('{{n}} righe selezionate', { n: chosen.length })}</span>
      <TableExport table={table} name={exportName || caption || tr('Elenco')} only={chosen} label={tr('Esporta selezionati')} />
      {bulkActions?.(chosen, clearChosen)}
      <Button variant="link" onClick={clearChosen} className="ml-auto px-3 py-1.5 text-slate-600">{tr('Annulla selezione')}</Button>
    </div>
  );
  const pinned = wide ? 'sticky right-0 border-l border-line' : '';
  const ids = rows.map(rowKey);
  const selectedVisible = selection ? ids.filter((id) => selection.selected.has(id)) : [];
  const allSelected = ids.length > 0 && selectedVisible.length === ids.length;
  // Solo le righe in vista: quelle oltre "Mostra altre" non si selezionano senza vederle
  const toggleAll = () => {
    if (!selection) return;
    const n = new Set(selection.selected);
    for (const id of ids) if (allSelected) n.delete(id); else n.add(id);
    selection.onChange(n);
  };
  const toggleOne = (id: RowId) => {
    if (!selection) return;
    const n = new Set(selection.selected);
    if (n.has(id)) n.delete(id); else n.add(id);
    selection.onChange(n);
  };
  const colCount = visible.length + (selection ? 1 : 0) + (showNumbers ? 1 : 0) + (rowActions ? 1 : 0);
  const primary = visible.find((c) => c.primary) ?? visible[0];

  const rowCls = (r: T, id: RowId, idx = 0) => [
    selection?.selected.has(id) ? 'bg-sky-50/60' : idx % 2 === 1 ? 'zebra-row hover:bg-slate-50' : 'hover:bg-slate-50',
    onRowClick ? 'cursor-pointer focus-ring-inset' : '',
    rowClassName?.(r) ?? ''
  ].join(' ');
  const clickRow = (r: T) => (e: React.MouseEvent) => {
    if (!onRowClick) return;
    // I clic su link, pulsanti e caselle della riga fanno la loro azione, non aprono la riga
    if ((e.target as HTMLElement).closest('a,button,input,select,textarea,label')) return;
    onRowClick(r);
  };

  // Righe cliccabili raggiungibili anche da tastiera (Tab, poi Invio o barra spaziatrice)
  const rowKeyProps = (r: T) => (onRowClick ? {
    tabIndex: 0,
    onKeyDown: (e: React.KeyboardEvent) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onRowClick(r); }
    }
  } : {});

  const tableView = () => (
    // `relative`: i testi nascosti (sr-only) restano dentro la tabella e non allargano la pagina
    <div ref={boxRef} className={`relative ${boxClass ? `overflow-auto scroll-box ${boxClass}` : 'overflow-x-auto'}`}>
      <table className="w-full text-xs">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className={`bg-head text-slate-600 border-b border-line ${boxClass ? 'sticky top-0 z-10' : ''}`}>
          <tr>
            {selection && (
              <th className="pl-3 pr-1 py-2.5 w-6">
                <label className={CHECK_AREA}><input type="checkbox" checked={allSelected} onChange={toggleAll} disabled={ids.length === 0} aria-label={tr('Seleziona tutte le righe visualizzate')} className="cursor-pointer" /></label>
              </th>
            )}
            {showNumbers && (
              <th className={`${selection ? 'pl-1' : 'pl-3'} pr-1 py-2.5 w-6 text-right font-medium text-muted tabular-nums`} aria-label={tr('Numero riga')}>#</th>
            )}
            {visible.map((c) =>
              c.sortValue ? (
                <SortableTh key={c.key} label={c.label} sortKey={c.key} sort={sort} onSort={toggleSort} align={c.align} />
              ) : (
                <th key={c.key} className={`px-3 py-2.5 font-medium ${ALIGN[c.align || 'left']}`}>{c.label}</th>
              )
            )}
            {rowActions && <th className={`px-3 py-2.5 text-right font-medium ${wide ? `${pinned} bg-head` : ''}`}>{actionsLabel || <span className="sr-only">{tr('Azioni')}</span>}</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {loading ? (
            Array.from({ length: 6 }, (_, r) => (
              <tr key={r} aria-hidden="true">
                {Array.from({ length: colCount }, (_, c) => <td key={c} className="px-3 py-2.5"><Skeleton className="h-4 w-full" /></td>)}
              </tr>
            ))
          ) : rows.length === 0 ? (
            <tr><td colSpan={colCount}>{empty ?? <div className="px-4 py-8 text-center text-muted">{tr('Nessun dato.')}</div>}</td></tr>
          ) : rows.map((r, idx) => {
            const id = rowKey(r);
            return (
              <tr key={id} className={`align-top ${rowCls(r, id, idx)}`} onClick={clickRow(r)} {...rowKeyProps(r)}>
                {selection && (
                  <td className="pl-3 pr-1 py-2">
                    <label className={CHECK_AREA}><input type="checkbox" checked={selection.selected.has(id)} onChange={() => toggleOne(id)} aria-label={selection.label?.(r) ?? tr('Seleziona la riga')} className="cursor-pointer" /></label>
                  </td>
                )}
                {showNumbers && (
                  <td className={`${selection ? 'pl-1' : 'pl-3'} pr-1 py-2 text-right font-mono text-muted tabular-nums select-none`}>{idx + 1}</td>
                )}
                {visible.map((c) => <td key={c.key} className={`px-3 py-2 ${ALIGN[c.align || 'left']} ${c.className || ''}`}>{c.render(r)}</td>)}
                {rowActions && <td className={`px-3 py-2 text-right whitespace-nowrap ${wide ? `${pinned} bg-white` : ''}`}>{rowActions(r)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const moreBar = () => !loading && allRows.length > rows.length && (
    <div className="flex flex-wrap items-center justify-center gap-2 px-3 py-3 border-t border-line bg-head text-xs text-slate-600">
      <span role="status">{tr('{{shown}} di {{total}}', { shown: rows.length, total: allRows.length })}</span>
      <Button size="sm" onClick={() => setLimit(limit + pageSize)}>{tr('Mostra altre {{n}}', { n: Math.min(pageSize, allRows.length - rows.length) })}</Button>
      {allRows.length - rows.length > pageSize && <Button size="sm" variant="ghost" onClick={() => setLimit(allRows.length)}>{tr('Mostra tutte')}</Button>}
    </div>
  );

  if (!cards || !narrow) return <div className={className}>{selectionBar()}{tableView()}{moreBar()}</div>;

  const cardView = () => (
    <div className="divide-y divide-line text-xs" role="list" aria-label={caption}>
      {loading ? (
        Array.from({ length: 4 }, (_, i) => <div key={i} className="p-3 space-y-2" aria-hidden="true"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-4 w-full" /></div>)
      ) : rows.length === 0 ? (
        empty ?? <div className="px-4 py-8 text-center text-muted">{tr('Nessun dato.')}</div>
      ) : (
        <>
          {selection && (
            <label className="flex items-center gap-2 px-3 py-2 bg-head font-medium text-slate-600">
              <input type="checkbox" checked={allSelected} onChange={toggleAll} className="cursor-pointer" /> {tr('Seleziona tutte ({{n}})', { n: ids.length })}
            </label>
          )}
          {rows.map((r, idx) => {
            const id = rowKey(r);
            const others = visible.filter((c) => c !== primary && !c.hideOnCard);
            const at = (place: DataColumn<T, K>['card']) => others.filter((c) => c.card === place);
            const plain = (c: DataColumn<T, K>) => <React.Fragment key={c.key}><span className="sr-only">{c.label}: </span>{c.render(r)}</React.Fragment>;
            const rest = at(undefined);
            return (
              <div key={id} role="listitem" className={`p-3 space-y-2 ${rowCls(r, id, idx)}`} onClick={clickRow(r)} {...rowKeyProps(r)}>
                <div className="flex items-start gap-2">
                  {selection && <input type="checkbox" checked={selection.selected.has(id)} onChange={() => toggleOne(id)} aria-label={selection.label?.(r) ?? tr('Seleziona la riga')} className="mt-0.5 cursor-pointer" />}
                  {numbered && rowNumbers && <span className="shrink-0 font-mono text-muted tabular-nums pt-0.5">#{idx + 1}</span>}
                  <div className="flex-1 min-w-0 text-sm">{primary?.render(r)}</div>
                  {at('aside').map((c) => <div key={c.key} className="shrink-0 text-right">{plain(c)}</div>)}
                </div>
                {at('inline').length > 0 && <div className="flex flex-wrap gap-x-3 gap-y-0.5">{at('inline').map((c) => <div key={c.key}>{plain(c)}</div>)}</div>}
                {at('line').map((c) => <div key={c.key} className="min-w-0 break-words">{plain(c)}</div>)}
                {rest.length > 0 && (
                  <dl className="grid grid-cols-[minmax(84px,auto)_1fr] gap-x-3 gap-y-1">
                    {rest.map((c) => (
                      <React.Fragment key={c.key}>
                        <dt className="text-muted font-medium">{c.label}</dt>
                        <dd className="min-w-0 break-words">{c.render(r)}</dd>
                      </React.Fragment>
                    ))}
                  </dl>
                )}
                {rowActions && <div className="flex flex-wrap justify-end gap-2">{rowActions(r)}</div>}
              </div>
            );
          })}
        </>
      )}
    </div>
  );

  // Ordinabili: le colonne visibili, più quella attiva anche se nascosta (così il menu dice sempre il vero)
  const sortOptions = sortable.filter((c) => c.key === sort.key || visible.includes(c));
  const sortBar = () => (
    <div className="flex items-center gap-2 px-3 py-2 border-b border-line bg-head text-xs">
      <label className="flex flex-1 min-w-0 items-center gap-2 font-medium text-slate-600">
        <span className="shrink-0">{tr('Ordina per')}</span>
        <Select value={sort.key} onChange={(e) => setSort({ key: e.target.value as K, dir: 'asc' })} className="flex-1 min-w-0 font-normal text-slate-800">
          {sortOptions.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </Select>
      </label>
      <button
        type="button"
        onClick={() => setSort({ key: sort.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}
        aria-label={sort.dir === 'asc' ? tr('Ordine crescente: passa a decrescente') : tr('Ordine decrescente: passa a crescente')}
        className={buttonClass('secondary', 'sm', 'shrink-0')}
      >
        {sort.dir === 'asc' ? <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" /> : <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />}
        {sort.dir === 'asc' ? tr('Crescente') : tr('Decrescente')}
      </button>
    </div>
  );

  return (
    <div className={className}>
      {selectionBar()}
      {!loading && rows.length > 1 && sortOptions.length > 1 && sortBar()}
      {cardView()}
      {moreBar()}
    </div>
  );
}
