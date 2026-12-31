import React from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useTopBar } from '../../context/TopBarContext';
import { InfoTip } from './InfoTip';

/** Aspetto di un riquadro, per gli elementi che non possono essere un `Card` (moduli, sezioni). */
export const cardClass = 'bg-white rounded-lg border border-line';

/** Riquadro bianco con bordo, base di quasi tutte le sezioni (lotto v11). */
export function Card({ className = '', padded = true, children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { padded?: boolean }) {
  return (
    <div className={`${cardClass} ${padded ? 'p-4' : ''} ${className}`} {...rest}>
      {children}
    </div>
  );
}

/** Testata di un riquadro senza margine interno: titolo, conteggio, spiegazione in ⓘ e azioni a destra. */
export function CardHeader({ title, count, info, actions, level = 2, id }: { title: string; count?: React.ReactNode; info?: React.ReactNode; actions?: React.ReactNode; level?: 2 | 3; id?: string }) {
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-line">
      <div className="flex items-center gap-2 min-w-0">
        <Heading id={id} className="text-sm font-semibold text-slate-900">{title}</Heading>
        {count !== undefined && <span className="text-xs text-muted tabular-nums">{count}</span>}
        {info && <InfoTip about={title}>{info}</InfoTip>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Intestazione di pagina: proiettata automaticamente nella TopBar condivisa quando disponibile (salvo `inline`). */
export function PageHeader({ title, info, beside, subtitle, actions, inline = false }: { title: React.ReactNode; info?: React.ReactNode; beside?: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; inline?: boolean }) {
  const topBar = useTopBar();
  if (topBar && !inline) {
    return (
      <>
        {topBar.title && createPortal(
          <div className="flex items-center gap-1.5 min-w-0">
            <h1 className="min-w-0 text-base md:text-lg font-semibold leading-tight text-slate-900 truncate">{title}</h1>
            {info && <InfoTip about={typeof title === 'string' ? title : ''}>{info}</InfoTip>}
            {beside}
          </div>,
          topBar.title
        )}
        {subtitle && topBar.subtitle && createPortal(<div className="text-xs text-muted truncate">{subtitle}</div>, topBar.subtitle)}
        {actions && topBar.actions && createPortal(<div className="flex flex-wrap max-md:flex-nowrap items-center gap-1.5">{actions}</div>, topBar.actions)}
      </>
    );
  }
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-1">
          <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
          {info && <InfoTip about={typeof title === 'string' ? title : ''}>{info}</InfoTip>}
          {beside}
        </div>
        {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Riga di numeri: un solo riquadro diviso da linee; su schermi stretti va a capo. */
export function StatRow({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <div className={`${cardClass} overflow-hidden ${className}`}><div className="flex flex-wrap gap-px bg-line *:flex-1 *:basis-36">{children}</div></div>;
}

/**
 * Numero con la sua descrizione, dentro una `StatRow`; con `to` apre l'elenco relativo.
 * `alert` colora il numero solo quando c'è qualcosa da fare (diverso da zero).
 */
export function Stat({ label, value, detail, alert, to }: { label: React.ReactNode; value: React.ReactNode; detail?: React.ReactNode; alert?: 'red' | 'amber' | false; to?: string }) {
  const tone = alert === 'red' ? 'text-rose-700' : alert === 'amber' ? 'text-amber-800' : 'text-slate-900';
  const body = (
    <>
      <div className={`text-lg font-semibold tabular-nums ${tone}`}>{value}</div>
      <div className="text-xs text-slate-700">{label}</div>
      {detail && <div className="text-xs text-muted">{detail}</div>}
    </>
  );
  const box = 'block bg-white px-4 py-3';
  return to
    ? <Link to={to} className={`${box} hover:bg-slate-50 transition-colors focus-ring-inset`}>{body}</Link>
    : <div className={box}>{body}</div>;
}
