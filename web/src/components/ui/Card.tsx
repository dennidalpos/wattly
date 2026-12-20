import React from 'react';

/** Riquadro bianco con bordo, base di quasi tutte le sezioni (lotto v11). */
export function Card({ className = '', padded = true, children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { padded?: boolean }) {
  return (
    <div className={`bg-white rounded-xl border border-slate-200 ${padded ? 'p-4' : ''} ${className}`} {...rest}>
      {children}
    </div>
  );
}

/** Intestazione di una sezione: titolo, descrizione facoltativa e azioni a destra. */
export function SectionHeader({ title, description, actions, className = '' }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-2 ${className}`}>
      <div className="min-w-0">
        <h3 className="text-sm font-extrabold text-slate-900">{title}</h3>
        {description && <p className="text-xs text-slate-500 mt-0.5">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Intestazione di pagina: titolo, sottotitolo e azioni. */
export function PageHeader({ title, subtitle, actions }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-xl font-extrabold text-slate-900">{title}</h2>
        {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
