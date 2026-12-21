import React from 'react';
import { useUiPrefs } from '../../lib/ui-prefs';

/** Altezza dei riquadri delle tabelle principali: quasi tutto lo schermo, mai meno di 22 rem. */
export const SCROLL_BOX_TABLE = 'max-h-[max(22rem,calc(100dvh-15rem))]';

const HEIGHTS = {
  sm: 'max-h-64',
  md: 'max-h-[360px]',
  lg: 'max-h-[60vh]',
  screen: SCROLL_BOX_TABLE
} as const;

/**
 * Riquadro con scorrimento interno per elenchi lunghi dentro una pagina (storico, allegati, scadenze...):
 * si scorre l'elenco, non la pagina intera. Con Preferenze → "Riquadri a scorrimento" spento l'elenco si allunga.
 */
export function ScrollBox({ height = 'md', className = '', children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { height?: keyof typeof HEIGHTS }) {
  const { scrollBoxes } = useUiPrefs();
  return (
    <div className={`${scrollBoxes ? `scroll-box overflow-y-auto ${HEIGHTS[height]}` : ''} ${className}`} {...rest}>
      {children}
    </div>
  );
}
