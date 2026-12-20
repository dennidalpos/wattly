import React from 'react';
import { Link } from 'react-router-dom';

/** Riquadro bianco con bordo, base di quasi tutte le sezioni (lotto v11). */
export function Card({ className = '', padded = true, children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { padded?: boolean }) {
  return (
    <div className={`bg-white rounded-xl border border-line ${padded ? 'p-4' : ''} ${className}`} {...rest}>
      {children}
    </div>
  );
}

/** Intestazione di una sezione: titolo, descrizione facoltativa e azioni a destra. */
export function SectionHeader({ title, description, actions, className = '' }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-2 ${className}`}>
      <div className="min-w-0">
        <h2 className="text-sm font-extrabold text-slate-900">{title}</h2>
        {description && <p className="text-xs text-muted mt-0.5">{description}</p>}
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
        <h1 className="text-xl font-extrabold text-slate-900">{title}</h1>
        {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Numero in evidenza con la sua descrizione; con `to` tutto il riquadro apre l'elenco relativo. */
export function StatCard({ label, value, detail, icon, tone = 'text-slate-900', to }: { label: React.ReactNode; value: React.ReactNode; detail?: React.ReactNode; icon?: React.ReactNode; tone?: string; to?: string }) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className={`text-xl font-black ${tone}`}>{value}</span>
        {icon && <span className={tone} aria-hidden="true">{icon}</span>}
      </div>
      <div className="text-xs font-semibold text-slate-600">{label}</div>
      {detail && <div className="text-xs text-muted mt-1">{detail}</div>}
    </>
  );
  const box = 'block bg-white rounded-xl border border-line p-3';
  return to ? <Link to={to} className={`${box} hover:border-sky-400 transition`}>{body}</Link> : <div className={box}>{body}</div>;
}
