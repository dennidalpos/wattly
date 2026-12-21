import React, { useState } from 'react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { tr } from '../../i18n';
import { Button } from './Button';
import { Field, Select } from './Field';
import { SearchInput } from './SearchInput';
import { SidePanel } from './SidePanel';
import { useIsNarrow } from './DataTable';
import { cardClass } from './Card';

export interface FilterDef {
  key: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** Testo dell'opzione senza filtro, es. "Tutti gli stati". */
  allLabel: string;
  options: Array<{ value: string; label: string }>;
  /** Prima degli altri nella barra; con `compact` è l'unico tipo in vista. */
  primary?: boolean;
}

/**
 * Barra dei filtri di un elenco: ricerca sempre in vista e, su schermi larghi, i filtri accanto (prima i principali).
 * Con `compact` (elenchi con molti filtri) restano accanto solo i principali, gli altri stanno nel pannello "Filtri".
 * Su telefono i filtri stanno nel pannello laterale; un filtro attivo non in vista compare come etichetta da togliere.
 */
export function FilterBar({ search, filters, resultCount, onReset, compact = false, children }: {
  search: { value: string; onChange: (v: string) => void; placeholder: string; label: string };
  filters: FilterDef[];
  resultCount: number;
  onReset: () => void;
  compact?: boolean;
  /** Altri comandi a destra, es. <ColumnPicker/>. */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const narrow = useIsNarrow();
  const inline = narrow ? [] : [...filters.filter((f) => f.primary), ...(compact ? [] : filters.filter((f) => !f.primary))];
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
    <div className={`${cardClass} p-3 space-y-2.5 text-xs`}>
      <div className="flex flex-wrap items-center gap-2.5">
        <SearchInput
          label={search.label}
          value={search.value}
          onChange={(e) => search.onChange(e.target.value)}
          placeholder={search.placeholder}
          className="basis-full md:basis-56 md:flex-1"
        />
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
              className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-sky-50 border border-sky-200 text-brand-strong font-semibold hover:bg-sky-100 cursor-pointer"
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
