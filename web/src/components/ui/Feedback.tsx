import React from 'react';
import { AlertTriangle, CheckCircle2, CircleAlert, Inbox, Info, RefreshCw } from 'lucide-react';
import { tr } from '../../i18n';
import { Button } from './Button';
import { cardClass } from './Card';

/** Blocco grigio animato al posto di un contenuto in caricamento (lotto v11). */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-slate-200/80 ${className}`} aria-hidden="true" />;
}

/** Sagoma di una pagina in caricamento: titolo, riquadri e righe di tabella. */
export function PageSkeleton({ rows = 6, label = tr('Caricamento…') }: { rows?: number; label?: string }) {
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-6 w-64" />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16 rounded-lg" />)}
      </div>
      <div className={`${cardClass} p-3 space-y-2`}>
        {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-5 w-full" />)}
      </div>
    </div>
  );
}

/** Stato vuoto: messaggio e, se utile, l'azione suggerita. */
export function EmptyState({ title, description, action, icon }: { title: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-8 px-4 gap-2">
      <div className="text-slate-300">{icon || <Inbox className="w-8 h-8" />}</div>
      <div className="text-sm font-semibold text-slate-700">{title}</div>
      {description && <div className="text-xs text-muted max-w-md">{description}</div>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

/** Dati non caricati: dice cosa è successo e permette di riprovare, al posto di un caricamento senza fine. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="bg-white rounded-lg border border-rose-200">
      <EmptyState
        icon={<AlertTriangle className="w-8 h-8 text-rose-600" />}
        title={tr('Dati non caricati')}
        description={message}
        action={<Button onClick={onRetry} icon={<RefreshCw className="w-3.5 h-3.5" />}>{tr('Riprova')}</Button>}
      />
    </div>
  );
}

const NOTICE = {
  neutral: { cls: 'bg-head border-line text-slate-700', icon: Info },
  info: { cls: 'bg-sky-50 border-sky-200 text-brand-strong', icon: Info },
  success: { cls: 'bg-emerald-50 border-emerald-200 text-emerald-900', icon: CheckCircle2 },
  warning: { cls: 'bg-amber-50 border-amber-200 text-amber-900', icon: AlertTriangle },
  error: { cls: 'bg-rose-50 border-rose-200 text-rose-800', icon: CircleAlert }
};
export type NoticeTone = keyof typeof NOTICE;

/**
 * Messaggio fisso dentro la pagina (avvisi che devono restare visibili, non le notifiche di esito): unico riquadro
 * colorato dell'app. Con `title` ha una riga in evidenza con l'icona; gli errori sono annunciati dai lettori di schermo.
 */
export function Notice({ tone = 'info', title, children, className = '', role = tone === 'error' ? 'alert' : undefined, ...rest }: { tone?: NoticeTone; title?: React.ReactNode } & Omit<React.ComponentProps<'div'>, 'title'>) {
  const { cls, icon: Icon } = NOTICE[tone];
  return (
    <div role={role} className={`p-3 rounded-md border text-xs ${cls} ${className}`} {...rest}>
      {title && <div className="flex items-start gap-1.5 font-semibold"><Icon className="mt-px w-4 h-4 shrink-0" aria-hidden="true" /> <span className="min-w-0">{title}</span></div>}
      {children}
    </div>
  );
}
