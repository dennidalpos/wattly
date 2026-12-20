import React from 'react';
import { Link } from 'react-router-dom';
import { InfoTip } from './InfoTip';

/** Aspetto di un riquadro, per gli elementi che non possono essere un `Card` (moduli, sezioni). */
export const cardClass = 'bg-white rounded-xl border border-line';

/** Riquadro bianco con bordo, base di quasi tutte le sezioni (lotto v11). */
export function Card({ className = '', padded = true, children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { padded?: boolean }) {
  return (
    <div className={`${cardClass} ${padded ? 'p-4' : ''} ${className}`} {...rest}>
      {children}
    </div>
  );
}

/** Testata grigia di un riquadro senza margine interno: titolo, conteggio, spiegazione in ⓘ e azioni a destra. */
export function CardHeader({ title, count, info, icon, actions, level = 2, id }: { title: string; count?: React.ReactNode; info?: React.ReactNode; icon?: React.ReactNode; actions?: React.ReactNode; level?: 2 | 3; id?: string }) {
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-head border-b border-line rounded-t-[11px]">
      <div className="flex items-center gap-2 min-w-0">
        {icon}
        <Heading id={id} className="text-sm font-extrabold text-slate-900">{title}</Heading>
        {count !== undefined && <span className="text-xs font-bold text-muted">{count}</span>}
        {info && <InfoTip about={title}>{info}</InfoTip>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Intestazione di pagina: titolo, spiegazione in ⓘ, riga di dati (conteggi, data) e azioni. */
export function PageHeader({ title, info, subtitle, actions }: { title: string; info?: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-1">
          <h1 className="text-xl font-extrabold text-slate-900">{title}</h1>
          {info && <InfoTip about={title}>{info}</InfoTip>}
        </div>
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
  const box = `block ${cardClass} p-3`;
  return to ? <Link to={to} className={`${box} hover:border-brand transition`}>{body}</Link> : <div className={box}>{body}</div>;
}
