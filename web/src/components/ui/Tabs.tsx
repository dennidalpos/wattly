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
  return <div ref={bar} className={`flex gap-1 border-b border-field overflow-x-auto overflow-y-hidden scrollbar-none lg:flex-wrap lg:overflow-visible ${className}`} {...rest}>{children}</div>;
}

/** Linguetta a cartella, pulsante o link: quella aperta è bianca con la riga blu in alto, le altre sono grigie. */
export function tabClass(active: boolean): string {
  return `px-3.5 py-2 text-xs font-bold whitespace-nowrap shrink-0 rounded-t-lg border border-t-[3px] -mb-px transition cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600 ${active ? 'bg-white border-field border-t-brand border-b-white text-brand-strong' : 'bg-slate-300/60 border-line border-b-field text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`;
}

/** Linguetta di secondo livello, dentro una sezione che ha già le linguette a cartella. */
export function subTabClass(active: boolean): string {
  return `px-3.5 py-2 text-xs font-bold whitespace-nowrap shrink-0 border-b-2 -mb-px transition cursor-pointer ${active ? 'border-sky-700 text-brand-strong' : 'border-transparent text-muted hover:text-slate-800'}`;
}
