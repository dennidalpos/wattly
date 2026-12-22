import React from 'react';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';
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

/** Righe di tabella in caricamento, da mettere dentro <tbody>. */
export function TableSkeletonRows({ cols, rows = 6 }: { cols: number; rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden="true">
          {Array.from({ length: cols }, (_, c) => (
            <td key={c} className="px-3 py-2.5"><Skeleton className="h-4 w-full" /></td>
          ))}
        </tr>
      ))}
    </>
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

/** Messaggio fisso dentro la pagina (avvisi che devono restare visibili, non le notifiche di esito). */
export function Notice({ tone = 'info', children, className = '' }: { tone?: 'info' | 'success' | 'warning' | 'error'; children: React.ReactNode; className?: string }) {
  const cls = {
    info: 'bg-sky-50 border-sky-200 text-brand-strong',
    success: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    warning: 'bg-amber-50 border-amber-200 text-amber-900',
    error: 'bg-rose-50 border-rose-200 text-rose-800'
  }[tone];
  return <div role={tone === 'error' ? 'alert' : undefined} className={`p-3 rounded-md border text-xs font-medium ${cls} ${className}`}>{children}</div>;
}
