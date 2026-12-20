import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Columns3, RotateCcw } from 'lucide-react';
import { usePreference } from '../context/PreferencesContext';
import { tr } from '../i18n';

export interface ColumnDef<K extends string = string> {
  key: K;
  label: string;
  /** Visibile di default (true se omesso) */
  defaultVisible?: boolean;
  /** Non nascondibile (es. colonna nome) */
  required?: boolean;
}

interface StoredColumns { order: string[]; hidden: string[] }

/**
 * Colonne di una tabella personalizzabili dall'utente (visibilità e ordine), salvate tra le sessioni.
 * Le colonne aggiunte in versioni successive compaiono automaticamente con la loro visibilità di default.
 */
export function useColumns<K extends string>(pageKey: string, defs: ColumnDef<K>[]) {
  const defaults: StoredColumns = useMemo(
    () => ({ order: defs.map((d) => d.key), hidden: defs.filter((d) => d.defaultVisible === false).map((d) => d.key) }),
    [defs]
  );
  const [stored, setStored, reset] = usePreference<StoredColumns>(`columns.${pageKey}`, defaults);

  const known = new Set(defs.map((d) => d.key as string));
  const order = [
    ...(stored.order || []).filter((k) => known.has(k)),
    ...defs.map((d) => d.key as string).filter((k) => !(stored.order || []).includes(k))
  ] as K[];
  const newKeys = defs.filter((d) => !(stored.order || []).includes(d.key));
  const hidden = new Set<string>([
    ...(stored.hidden || []).filter((k) => known.has(k)),
    ...newKeys.filter((d) => d.defaultVisible === false).map((d) => d.key)
  ]);
  for (const d of defs) if (d.required) hidden.delete(d.key);

  const visible = order.filter((k) => !hidden.has(k));
  const isVisible = (k: K) => !hidden.has(k);

  const save = (nextOrder: string[], nextHidden: Set<string>) => setStored({ order: nextOrder, hidden: [...nextHidden] });
  const toggle = (k: K) => {
    const h = new Set(hidden);
    if (h.has(k)) h.delete(k); else h.add(k);
    save(order, h);
  };
  const move = (k: K, dir: -1 | 1) => {
    const o = [...order];
    const i = o.indexOf(k);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    save(o, hidden);
  };

  return { defs, order, visible, isVisible, toggle, move, reset };
}

const PANEL_WIDTH = 256;

export function ColumnPicker<K extends string>({ cols }: { cols: ReturnType<typeof useColumns<K>> }) {
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  /** Pannello allineato a destra del pulsante, ma sempre dentro lo schermo (su telefono il pulsante può stare a sinistra). */
  const toggleOpen = () => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setLeft(Math.max(8, Math.min(r.right - PANEL_WIDTH, window.innerWidth - PANEL_WIDTH - 8)) - r.left);
    setOpen(!open);
  };
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const byKey = new Map(cols.defs.map((d) => [d.key as string, d]));

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
        title={tr('Scegli le colonne da visualizzare')}
      >
        <Columns3 className="w-3.5 h-3.5" /> {tr('Colonne')}
      </button>
      {open && (
        <div style={{ left, width: PANEL_WIDTH }} className="absolute z-30 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg p-2 text-xs">
          <div className="px-1.5 pb-1.5 text-xs text-slate-500">{tr('Le tue scelte vengono ricordate.')}</div>
          <ul className="max-h-80 overflow-y-auto">
            {cols.order.map((k, i) => {
              const d = byKey.get(k)!;
              return (
                <li key={k} className="flex items-center gap-1.5 px-1.5 py-1 rounded hover:bg-slate-50">
                  <input
                    id={`col-${k}`}
                    type="checkbox"
                    checked={cols.isVisible(k)}
                    disabled={d.required}
                    onChange={() => cols.toggle(k)}
                    className="cursor-pointer"
                  />
                  <label htmlFor={`col-${k}`} className={`flex-1 cursor-pointer ${d.required ? 'text-slate-500' : 'text-slate-700'}`}>{d.label}</label>
                  <button type="button" aria-label={tr('Sposta {{label}} su', { label: d.label })} disabled={i === 0} onClick={() => cols.move(k, -1)} className="p-0.5 rounded text-slate-500 hover:text-slate-700 disabled:opacity-30 cursor-pointer"><ArrowUp className="w-3 h-3" /></button>
                  <button type="button" aria-label={tr('Sposta {{label}} giù', { label: d.label })} disabled={i === cols.order.length - 1} onClick={() => cols.move(k, 1)} className="p-0.5 rounded text-slate-500 hover:text-slate-700 disabled:opacity-30 cursor-pointer"><ArrowDown className="w-3 h-3" /></button>
                </li>
              );
            })}
          </ul>
          <button type="button" onClick={() => cols.reset()} className="mt-1 w-full inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold cursor-pointer">
            <RotateCcw className="w-3 h-3" /> {tr('Ripristina predefinite')}
          </button>
        </div>
      )}
    </div>
  );
}
