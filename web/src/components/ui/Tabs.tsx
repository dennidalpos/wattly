import React, { useEffect, useRef } from 'react';

/** Riga di tab come etichette contornate: su schermi stretti scorre di lato e porta in vista quella aperta. */
export function TabBar({ variant = 'inline', className = '', children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { variant?: 'topbar' | 'inline' }) {
  const bar = useRef<HTMLDivElement>(null);
  const shown = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const active = bar.current?.querySelector<HTMLElement>('[aria-current], [aria-selected="true"]') ?? null;
    if (!bar.current || !active || active === shown.current) return;
    const a = active.getBoundingClientRect();
    if (a.width === 0) return;
    shown.current = active;
    let scroller: HTMLElement | null = bar.current;
    while (scroller && scroller !== document.body) {
      if (scroller.scrollWidth > scroller.clientWidth + 1 && /(auto|scroll)/.test(getComputedStyle(scroller).overflowX)) break;
      scroller = scroller.parentElement;
    }
    const box = scroller && scroller !== document.body ? scroller : bar.current;
    const b = box.getBoundingClientRect();
    if (a.left < b.left || a.right > b.right) box.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
  });
  const layout = variant === 'topbar'
    ? 'flex flex-nowrap items-center gap-1.5 overflow-x-auto overflow-y-hidden scrollbar-none'
    : 'flex items-center gap-1.5 overflow-x-auto overflow-y-hidden scrollbar-none sm:flex-wrap sm:overflow-visible';
  return <div ref={bar} className={`${layout} ${className}`} {...rest}>{children}</div>;
}

/** Etichetta-pulsante di una tab: contornata quando inattiva, evidenziata col colore principale quando aperta. */
export function tabClass(active: boolean): string {
  return `inline-flex items-center gap-1.5 px-2.5 py-1 max-md:py-1.5 rounded-md border text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-ring ${active ? 'bg-sky-100 border-brand text-brand-strong font-semibold shadow-xs' : 'bg-white border-field text-slate-700 font-medium hover:bg-slate-100 hover:text-slate-900'}`;
}

/** Scelta tra pochi gruppi di un elenco (es. periodi, stati), con il conteggio accanto. */
export function choiceClass(active: boolean, on = 'bg-sky-100 border-brand text-brand-strong', padding = 'px-3 py-1.5'): string {
  return `${padding} rounded-md border text-xs font-medium cursor-pointer transition-colors focus-ring ${active ? on : 'bg-white border-line text-slate-700 hover:border-field'}`;
}
