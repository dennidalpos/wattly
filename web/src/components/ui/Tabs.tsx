import React, { useEffect, useRef } from 'react';

/** Riga di linguette: su schermi stretti scorre di lato e porta in vista quella aperta. */
export function TabBar({ className = '', children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  const bar = useRef<HTMLDivElement>(null);
  const shown = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const active = bar.current?.querySelector<HTMLElement>('[aria-current="page"], [aria-selected="true"]') ?? null;
    if (!bar.current || !active || active === shown.current) return;
    shown.current = active;
    const b = bar.current.getBoundingClientRect();
    const a = active.getBoundingClientRect();
    if (a.left < b.left || a.right > b.right) bar.current.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
  });
  return <div ref={bar} className={`flex gap-1 border-b border-line overflow-x-auto overflow-y-hidden scrollbar-none lg:flex-wrap lg:overflow-visible ${className}`} {...rest}>{children}</div>;
}

/** Linguetta, pulsante o link: quella aperta ha la riga del colore principale sotto. */
export function tabClass(active: boolean): string {
  return `px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 -mb-px transition-colors cursor-pointer focus-ring-inset ${active ? 'border-brand text-brand-strong' : 'border-transparent text-muted hover:text-slate-900'}`;
}

/** Scelta tra pochi gruppi di un elenco (es. periodi, stati), con il conteggio accanto. */
export function choiceClass(active: boolean, on = 'bg-sky-100 border-brand text-brand-strong', padding = 'px-3 py-1.5'): string {
  return `${padding} rounded-md border text-xs font-medium cursor-pointer transition-colors focus-ring ${active ? on : 'bg-white border-line text-slate-700 hover:border-field'}`;
}
