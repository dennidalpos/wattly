import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { tr } from '../../i18n';

/**
 * Pannello laterale (lotto v13): si apre da destra sopra la pagina, per modifiche rapide senza perdere l'elenco.
 * Su telefono occupa tutta la larghezza. Esc o clic sullo sfondo chiamano `onClose` (che può chiedere conferma
 * se ci sono modifiche non salvate). Il contenuto scorre; `footer` resta fisso in basso (pulsanti Salva/Annulla).
 */
export function SidePanel({
  open,
  title,
  subtitle,
  onClose,
  footer,
  children,
  width = 'max-w-md'
}: {
  open: boolean;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
  width?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      // Con una finestra di conferma aperta sopra il pannello, Esc chiude solo quella
      if (e.key === 'Escape' && !document.querySelector('[role="alertdialog"]')) onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    // Primo campo del pannello pronto per scrivere
    window.setTimeout(() => panelRef.current?.querySelector<HTMLElement>('input,select,textarea,button')?.focus(), 0);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="presentation">
      <div className="absolute inset-0 bg-slate-900/30" onClick={() => onCloseRef.current()} aria-hidden="true" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}
        className={`relative w-full ${width} h-full bg-white shadow-2xl flex flex-col`}>
        <div className="flex items-start gap-3 px-5 py-4 border-b border-slate-200">
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-extrabold text-slate-900">{title}</h2>
            {subtitle && <div className="text-xs text-slate-500 mt-0.5">{subtitle}</div>}
          </div>
          <button type="button" onClick={() => onCloseRef.current()} aria-label={tr('Chiudi')} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 text-xs">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}
