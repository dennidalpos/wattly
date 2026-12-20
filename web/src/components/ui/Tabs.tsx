import React from 'react';

/** Riga di linguette: su schermi stretti scorre di lato. */
export function TabBar({ className = '', children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={`flex gap-1 border-b border-line overflow-x-auto overflow-y-hidden scrollbar-none lg:flex-wrap lg:overflow-visible ${className}`} {...rest}>{children}</div>;
}

/** Aspetto di una linguetta, pulsante o link. */
export function tabClass(active: boolean): string {
  return `px-3.5 py-2 text-xs font-bold whitespace-nowrap shrink-0 border-b-2 -mb-px transition cursor-pointer ${active ? 'border-sky-700 text-brand-strong' : 'border-transparent text-muted hover:text-slate-800'}`;
}
