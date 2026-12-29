import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { usePortal } from '../../context/PortalContext';
import type { ScopeChoice } from '../../context/ScopeContext';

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

/** Dati di una pagina, riletti dopo ogni aggiornamento dal portale. Con `origin` la richiesta vale per quell'affiliazione, qualunque sia la scelta nella barra in alto. */
export function useLoaded<T>(url: string, origin?: string) {
  const { lastFinishedAt } = usePortal();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api<T>(url, origin ? { headers: { 'X-Wattly-Scope': origin } } : {}).then((d) => { setData(d); setError(''); }).catch((e) => setError((e as Error).message));
  }, [url, origin]);
  useEffect(load, [load, lastFinishedAt]);
  return { data, error, load };
}

/** Tutte le affiliazioni con le loro cifre: non segue la scelta nella barra in alto. */
export const useAffiliations = () => useLoaded<AffiliationsData>('/api/mandates/affiliations');
