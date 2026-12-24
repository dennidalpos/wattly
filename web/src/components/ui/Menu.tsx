import React, { useId, useRef, useState } from 'react';
import { buttonClass, type ButtonSize, type ButtonVariant } from './Button';

const GAP = 6;
const MARGIN = 8;
/** Larghezza del riquadro: w-64 o, con `wide`, w-88 */
const WIDTH = 256;
const WIDE = 352;

/** Voce di un menu a comparsa: classi comuni a link e pulsanti. */
export const menuItemClass = 'w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs text-left text-slate-700 hover:bg-slate-100 hover:text-slate-900 cursor-pointer focus-ring';

/** Voce che fa un'azione e chiude il menu. Per i link basta `menuItemClass`: il menu si chiude da solo. */
export function MenuItem({ icon, danger = false, onClick, children }: { icon?: React.ReactNode; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className={`${menuItemClass} ${danger ? 'text-rose-700 hover:text-rose-800' : ''}`} onClick={(e) => { e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover(); onClick(); }}>
      {icon}{children}
    </button>
  );
}

/**
 * Pulsante con un riquadro a comparsa, allineato al suo bordo destro (con `side="right"` si apre di fianco, per il menu laterale a icone). È un `popover` nativo: si chiude con Esc, con un
 * clic fuori o scegliendo un link, e il browser riporta il focus sul pulsante.
 * `label` è il nome letto dai lettori di schermo e quello del riquadro.
 */
export function Menu({ label, trigger, variant = 'ghost', size = 'sm', side = 'bottom', wide = false, className, current, children }: { label: string; trigger: React.ReactNode; variant?: ButtonVariant; size?: ButtonSize; side?: 'bottom' | 'right'; wide?: boolean; className?: string; current?: boolean; children: React.ReactNode }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  const place = () => {
    const b = button.current;
    const p = panel.current;
    if (!b || !p) return;
    const at = b.getBoundingClientRect();
    if (side === 'right') {
      // Verso l'alto dalla metà bassa dello schermo, così le voci restano visibili
      const up = at.top > window.innerHeight / 2;
      p.style.left = `${at.right + GAP + MARGIN}px`;
      p.style.top = up ? 'auto' : `${at.top}px`;
      p.style.bottom = up ? `${Math.max(MARGIN, window.innerHeight - at.bottom)}px` : 'auto';
      p.style.maxHeight = `${(up ? at.bottom : window.innerHeight - at.top) - MARGIN}px`;
      return;
    }
    p.style.top = `${at.bottom + GAP}px`;
    p.style.maxHeight = `${window.innerHeight - at.bottom - GAP - MARGIN}px`;
    // Allineato al pulsante, ma sempre dentro lo schermo (telefono)
    const screen = document.documentElement.clientWidth;
    p.style.right = `${Math.max(MARGIN, Math.min(screen - at.right, screen - (wide ? Math.min(WIDE, screen - 2 * MARGIN) : WIDTH) - MARGIN))}px`;
  };

  return (
    <>
      <button ref={button} type="button" popoverTarget={id} aria-label={label} title={label} aria-expanded={open} aria-current={current ? 'true' : undefined} className={className ?? buttonClass(variant, size)}>
        {trigger}
      </button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        role="group"
        aria-label={label}
        onBeforeToggle={(e) => { if (e.newState === 'open') { place(); setOpen(true); } }}
        onToggle={(e) => setOpen(e.newState === 'open')}
        onClick={(e) => { if ((e.target as HTMLElement).closest('a')) panel.current?.hidePopover(); }}
        className={`fixed inset-auto m-0 ${wide ? 'w-88' : 'w-64'} max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-line bg-white p-1.5 text-slate-700 shadow-lg`}
      >
        {open && children}
      </div>
    </>
  );
}
