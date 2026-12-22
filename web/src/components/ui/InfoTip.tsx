import React, { useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { tr } from '../../i18n';

const GAP = 6;
const MARGIN = 8;

/**
 * Icona ⓘ con una spiegazione breve: si apre con mouse, tastiera o tocco, si chiude con Esc.
 * Il riquadro è un `popover` nativo: sta sopra a tutto, anche dentro una finestra o un riquadro che taglia il contenuto.
 * `about` completa il nome letto dai lettori di schermo ("Informazioni: Provvigioni"). Niente link qui dentro: non sarebbero raggiungibili.
 */
export function InfoTip({ about, children }: { about: string; children: React.ReactNode }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);

  const show = () => {
    const b = button.current;
    const t = tip.current;
    if (!b || !t || t.matches(':popover-open')) return;
    t.showPopover();
    const at = b.getBoundingClientRect();
    const left = Math.min(at.left, document.documentElement.clientWidth - t.offsetWidth - MARGIN);
    const below = at.bottom + GAP;
    const fits = below + t.offsetHeight + MARGIN <= window.innerHeight;
    t.style.left = `${Math.max(MARGIN, left)}px`;
    t.style.top = `${fits ? below : Math.max(MARGIN, at.top - GAP - t.offsetHeight)}px`;
    setOpen(true);
    window.addEventListener('scroll', hide, { capture: true, once: true });
  };
  const hide = () => {
    if (tip.current?.matches(':popover-open')) tip.current.hidePopover();
    setOpen(false);
  };

  return (
    <span className="inline-flex align-middle font-normal normal-case tracking-normal">
      <button
        ref={button}
        type="button"
        aria-label={tr('Informazioni: {{about}}', { about })}
        aria-describedby={open ? id : undefined}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') show(); }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse') hide(); }}
        onFocus={show}
        onBlur={hide}
        onClick={show}
        onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); hide(); } }}
        className="inline-flex size-6 items-center justify-center rounded-full text-muted hover:text-brand cursor-help focus-visible:outline-2 focus-visible:outline-sky-600"
      >
        <Info className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <span
        ref={tip}
        id={id}
        role="tooltip"
        popover="manual"
        className="fixed inset-auto m-0 w-max max-w-72 rounded-md bg-slate-900 px-3 py-2 text-xs font-normal text-left whitespace-normal text-white shadow-lg"
      >
        {children}
      </span>
    </span>
  );
}
