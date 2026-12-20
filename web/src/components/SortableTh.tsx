import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { usePreference } from '../context/PreferencesContext';

export type SortDir = 'asc' | 'desc';

export interface SortState<K extends string = string> {
  key: K;
  dir: SortDir;
}

export function useTableSort<T, K extends string>(
  rows: T[],
  accessors: Record<K, (row: T) => string | number | boolean | null | undefined>,
  defaultKey: NoInfer<K>,
  defaultDir: SortDir = 'asc',
  /** Se indicato, l'ordinamento scelto viene ricordato per l'utente */
  persistKey?: string
) {
  const [localSort, setLocalSort] = useState<SortState<K>>({ key: defaultKey, dir: defaultDir });
  const [savedSort, setSavedSort] = usePreference<SortState<K>>(`sort.${persistKey || '_'}`, { key: defaultKey, dir: defaultDir });
  const candidate = persistKey ? savedSort : localSort;
  const sort: SortState<K> = candidate && candidate.key in accessors && (candidate.dir === 'asc' || candidate.dir === 'desc')
    ? candidate
    : { key: defaultKey, dir: defaultDir };

  const toggleSort = (key: K) => {
    const next: SortState<K> = sort.key === key ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' };
    if (persistKey) setSavedSort(next); else setLocalSort(next);
  };

  /** Colonna e verso scelti direttamente (menu "Ordina per" delle schede su telefono). */
  const setSort = (next: SortState<K>) => { if (persistKey) setSavedSort(next); else setLocalSort(next); };

  const sorted = useMemo(() => {
    const fn = accessors[sort.key];
    if (!fn) return rows;
    const copy = [...rows];
    copy.sort((a, b) => {
      const va = fn(a);
      const vb = fn(b);
      const emptyA = va === null || va === undefined || va === '';
      const emptyB = vb === null || vb === undefined || vb === '';
      if (emptyA && emptyB) return 0;
      if (emptyA) return 1;
      if (emptyB) return -1;

      let cmp = 0;
      if (typeof va === 'number' && typeof vb === 'number') {
        cmp = va - vb;
      } else if (typeof va === 'boolean' && typeof vb === 'boolean') {
        cmp = Number(va) - Number(vb);
      } else {
        cmp = String(va).localeCompare(String(vb), 'it', { numeric: true, sensitivity: 'base' });
      }
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [rows, sort, accessors]);

  return { sort, toggleSort, setSort, sorted };
}

export function SortableTh<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  align = 'left',
  className = '',
  uppercase = true
}: {
  label: string;
  sortKey: K;
  sort: SortState<K>;
  onSort: (k: K) => void;
  align?: 'left' | 'right' | 'center';
  className?: string;
  /** false per tabelle piccole: intestazioni in minuscolo, che occupano meno spazio */
  uppercase?: boolean;
}) {
  const active = sort.key === sortKey;
  const alignCls =
    align === 'right' ? 'justify-end text-right' : align === 'center' ? 'justify-center text-center' : 'justify-start text-left';

  return (
    <th aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined} className={`px-3 py-2.5 select-none ${className}`}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`w-full inline-flex items-center gap-1 font-bold ${uppercase ? 'uppercase tracking-wide' : 'whitespace-nowrap'} hover:text-brand transition cursor-pointer ${alignCls} ${
          active ? 'text-brand-strong' : 'text-slate-600'
        }`}
      >
        <span>{label}</span>
        {active ? (
          sort.dir === 'asc' ? (
            <ArrowUp className="w-3.5 h-3.5 shrink-0 text-sky-700" />
          ) : (
            <ArrowDown className="w-3.5 h-3.5 shrink-0 text-sky-700" />
          )
        ) : (
          <ArrowUpDown className="w-3 h-3 shrink-0 opacity-40" />
        )}
      </button>
    </th>
  );
}
