import React, { useId } from 'react';
import { X } from 'lucide-react';
import { tr } from '../../i18n';
import { IconButton } from './Button';
import { Dialog } from './Dialog';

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
  const titleId = useId();
  if (!open) return null;
  return (
    <Dialog onClose={onClose} aria-labelledby={titleId} className={`ml-auto w-full ${width} h-dvh max-h-none bg-white text-slate-900 shadow-2xl backdrop:bg-slate-900/30`}>
      <div className="h-full flex flex-col">
        <div className="flex items-start gap-3 px-5 py-4 border-b border-line">
          <div className="flex-1 min-w-0">
            <h2 id={titleId} className="text-base font-extrabold text-slate-900">{title}</h2>
            {subtitle && <div className="text-xs text-muted mt-0.5">{subtitle}</div>}
          </div>
          <IconButton label={tr('Chiudi')} onClick={onClose}><X className="w-4 h-4" /></IconButton>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 text-xs">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-line bg-slate-50 flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </Dialog>
  );
}
