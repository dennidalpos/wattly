import React, { createContext, useContext, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, DATA_CHANGED_EVENT } from '../api/client';
import { tr } from '../i18n';
import { useScope } from './ScopeContext';
import { usePortal } from './PortalContext';

interface Counts { expiring: number; ko: number; koOnPortal: boolean; koReversals: number; toFix: number }
const Ctx = createContext<Counts | null>(null);

/** Contatori del menu: gli stessi numeri di Oggi. Si aggiornano cambiando pagina, dopo un salvataggio e dopo il portale. */
export function MenuCountsProvider({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const { lastFinishedAt } = usePortal();
  const { scope } = useScope();
  const [counts, setCounts] = useState<Counts | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    let seq = 0;
    const load = () => {
      const mine = ++seq;
      api<Counts>('/api/dashboard/counts').then((r) => { if (mine === seq) setCounts(r); }).catch(() => { /* restano gli ultimi numeri */ });
    };
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(load, 300); };
    load();
    window.addEventListener(DATA_CHANGED_EVENT, later);
    return () => { seq++; window.clearTimeout(timer); window.removeEventListener(DATA_CHANGED_EVENT, later); };
  }, [pathname, lastFinishedAt, scope]);
  return <Ctx.Provider value={counts}>{children}</Ctx.Provider>;
}

export const useMenuCounts = () => useContext(Ctx);

/** Dove si vedono le pratiche KO: con sole righe del portale il portale, con le stesse righe contate, altrimenti l'elenco delle pratiche, che le comprende. */
export const koLink = (onPortal?: boolean) => (onPortal ? '/pratiche/portale?gruppo=gestire' : '/pratiche?status=KO');

/** Numero di una pagina, accanto alla sua voce del menu e alla sua linguetta; con zero non compare nulla. */
export function MenuCount({ to }: { to: string }) {
  const counts = useContext(Ctx);
  // Le KO stanno accanto alla pagina che le mostra, come il link di Oggi e degli avvisi (le due pagine le vedono tutti)
  const koPage = koLink(counts?.koOnPortal).split('?')[0];
  const n = to === '/pratiche/scadenze' ? counts?.expiring : to === koPage ? counts?.ko : to === '/clienti/da-sistemare' ? counts?.toFix : 0;
  if (!n) return null;
  const ko = to !== '/pratiche/scadenze';
  const label = to === '/clienti/da-sistemare' ? tr('Da correggere: {{n}}', { n }) : ko ? tr('Pratiche KO: {{n}}', { n }) : tr('Forniture da ricontattare: {{n}}', { n });
  return (
    <span title={label} className={`shrink-0 rounded px-1.5 text-xs font-medium tabular-nums ${ko ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>
      <span aria-hidden="true">{n}</span><span className="sr-only">{label}</span>
    </span>
  );
}
