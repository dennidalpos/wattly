import React, { useId, useRef, useState } from 'react';
import { buttonClass, type ButtonVariant } from './Button';

const GAP = 6;
const MARGIN = 8;
/** Larghezza del riquadro (w-64) */
const WIDTH = 256;

/** Voce di un menu a comparsa: classi comuni a link e pulsanti. */
export const menuItemClass = 'w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs text-left text-slate-700 hover:bg-slate-100 hover:text-slate-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-sky-600';

/**
 * Pulsante con un riquadro a comparsa, allineato al suo bordo destro. È un `popover` nativo: si chiude con Esc, con un
 * clic fuori o scegliendo un link, e il browser riporta il focus sul pulsante.
 * `label` è il nome letto dai lettori di schermo e quello del riquadro.
 */
export function Menu({ label, trigger, variant = 'ghost', children }: { label: string; trigger: React.ReactNode; variant?: ButtonVariant; children: React.ReactNode }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  const place = () => {
    const b = button.current;
    const p = panel.current;
    if (!b || !p) return;
    const at = b.getBoundingClientRect();
    p.style.top = `${at.bottom + GAP}px`;
    // Allineato al pulsante, ma sempre dentro lo schermo (telefono)
    const screen = document.documentElement.clientWidth;
    p.style.right = `${Math.max(MARGIN, Math.min(screen - at.right, screen - WIDTH - MARGIN))}px`;
  };

  return (
    <>
      <button ref={button} type="button" popoverTarget={id} aria-label={label} title={label} aria-expanded={open} className={buttonClass(variant, 'sm')}>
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
        className="fixed inset-auto m-0 w-64 max-w-[calc(100vw-1rem)] rounded-lg border border-line bg-white p-1.5 text-slate-700 shadow-lg"
      >
        {open && children}
      </div>
    </>
  );
}
