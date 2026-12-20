import React, { useState } from 'react';
import { RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { tr } from '../../i18n';
import { Button } from './Button';
import { Field, Select } from './Field';
import { SidePanel } from './SidePanel';
import { useIsNarrow } from './DataTable';

export interface FilterDef {
  key: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** Testo dell'opzione senza filtro, es. "Tutti gli stati". */
  allLabel: string;
  options: Array<{ value: string; label: string }>;
  /** Sempre in vista su schermi larghi; gli altri stanno nel pannello "Filtri". */
  primary?: boolean;
}

/**
 * Barra dei filtri di un elenco: ricerca sempre in vista, filtri principali accanto (solo su schermi larghi),
 * gli altri nel pannello laterale. Un filtro attivo non in vista compare come etichetta da togliere con un clic.
 */
export function FilterBar({ search, filters, resultCount, onReset, children }: {
  search: { value: string; onChange: (v: string) => void; placeholder: string; label: string };
  filters: FilterDef[];
  resultCount: number;
  onReset: () => void;
  /** Altri comandi a destra, es. <ColumnPicker/>. */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const narrow = useIsNarrow();
  const inline = narrow ? [] : filters.filter((f) => f.primary);
  const inPanel = filters.filter((f) => !inline.includes(f));
  const chips = inPanel.filter((f) => f.value);
  const anyActive = Boolean(search.value.trim()) || filters.some((f) => f.value);

  // Un valore ricordato ma assente dall'elenco attuale resta visibile, così si capisce perché mancano righe
  const options = (f: FilterDef) => (
    <>
      <option value="">{f.allLabel}</option>
      {f.value && !f.options.some((o) => o.value === f.value) && <option value={f.value}>{f.value}</option>}
      {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </>
  );

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative basis-full md:basis-56 md:flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={search.value}
            onChange={(e) => search.onChange(e.target.value)}
            placeholder={search.placeholder}
            aria-label={search.label}
            className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-sky-600 focus:outline-none"
          />
        </div>
        {inline.map((f) => (
          <div key={f.key} className="w-40">
            <Select value={f.value} onChange={(e) => f.onChange(e.target.value)} aria-label={f.label}>{options(f)}</Select>
          </div>
        ))}
        {inPanel.length > 0 && (
          <Button onClick={() => setOpen(true)} aria-haspopup="dialog" icon={<SlidersHorizontal className="w-3.5 h-3.5" />}>
            {chips.length > 0 ? tr('Filtri ({{n}})', { n: chips.length }) : tr('Filtri')}
          </Button>
        )}
        {children}
      </div>

      {anyActive && (
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => f.onChange('')}
              title={tr('Togli il filtro {{label}}', { label: f.label })}
              className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-sky-50 border border-sky-200 text-sky-900 font-semibold hover:bg-sky-100 cursor-pointer"
            >
              {f.label}: {f.options.find((o) => o.value === f.value)?.label ?? f.value} <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          ))}
          <Button variant="ghost" size="sm" onClick={onReset} icon={<RotateCcw className="w-3.5 h-3.5" />}>{tr('Togli i filtri')}</Button>
        </div>
      )}

      <SidePanel
        open={open}
        title={tr('Filtri')}
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button onClick={onReset} disabled={!anyActive}>{tr('Togli i filtri')}</Button>
            <Button variant="primary" onClick={() => setOpen(false)}>{tr('Mostra i risultati ({{n}})', { n: resultCount })}</Button>
          </>
        }
      >
        <div className="space-y-3">
          {inPanel.map((f) => (
            <Field key={f.key} label={f.label}>
              <Select value={f.value} onChange={(e) => f.onChange(e.target.value)}>{options(f)}</Select>
            </Field>
          ))}
        </div>
      </SidePanel>
    </div>
  );
}
