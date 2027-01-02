import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { useLatest } from '../../lib/useLatest';
import { usePortal } from '../../context/PortalContext';
import type { ScopeChoice } from '../../context/ScopeContext';
import type { Agency } from '../mandates/data';

export interface CommissionFigure { amount: number; rows: number }
/** `contracts` = pratiche in archivio; gli importi contano anche le righe del solo portale. */
export interface Figures { contracts: number; paid: CommissionFigure; toInvoice: CommissionFigure; inProgress: CommissionFigure; ko: CommissionFigure; reversed: CommissionFigure & { last: string | null } }
/** Affiliazione, o un'altra provenienza (portale senza agenzia, senza mandato), con le sue cifre. */
export interface AffiliationRow extends ScopeChoice {
  figures: Figures;
  suppliers: Array<{ id: number; name: string; slug: string }>;
  /** Agenzia senza elenco: vale per tutti i fornitori */
  anySupplier: boolean;
}
interface AffiliationsData { total: Figures; affiliations: AffiliationRow[] }

/** Agenzia di una voce; nessuna per i fornitori diretti e le altre provenienze. */
export const agencyOf = (key: string, agencies: Agency[]) => agencies.find((x) => key === `a:${x.id}`);

const NOTHING: CommissionFigure = { amount: 0, rows: 0 };
/** Voce di un'agenzia con cui l'utente non ha pratiche né mandati: tutte le cifre a zero. */
export const agencyRow = (x: Agency): AffiliationRow => ({
  key: `a:${x.id}`, kind: 'agenzia', name: x.name, portal: x.portalName, suppliers: x.suppliers, anySupplier: x.anySupplier,
  figures: { contracts: 0, paid: NOTHING, toInvoice: NOTHING, inProgress: NOTHING, ko: NOTHING, reversed: { ...NOTHING, last: null } }
});

/** Dati di una pagina, riletti dopo ogni aggiornamento dal portale. Con `origin` la richiesta vale per quell'affiliazione, qualunque sia la scelta nella barra in alto. */
export function useLoaded<T>(url: string, origin?: string) {
  const { lastFinishedAt } = usePortal();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const start = useLatest();
  const load = useCallback(() => {
    const isLast = start();
    api<T>(url, origin ? { headers: { 'X-Wattly-Scope': origin } } : {})
      .then((d) => { if (isLast()) { setData(d); setError(''); } })
      .catch((e) => { if (isLast()) setError((e as Error).message); });
  }, [url, origin, start]);
  useEffect(load, [load, lastFinishedAt]);
  return { data, error, load };
}

/** Tutte le affiliazioni con le loro cifre: non segue la scelta nella barra in alto. */
export const useAffiliations = () => useLoaded<AffiliationsData>('/api/mandates/affiliations');
