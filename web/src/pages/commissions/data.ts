import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { usePortal } from '../../context/PortalContext';

export interface CommissionsData {
  year: string;
  totals: { pagate: number; daFatturare: number; inLavorazione: number; perseKo: number; pagateAnno: number };
  byMonth: Array<{ mese: string; righe: number; importo: number }>;
  bySupplier: Array<{ gestore: string; righe: number; pagate: number; daFatturare: number; inLavorazione: number }>;
  /** Totali contati come nella dashboard di ogni portale (pagato + da fatturare, senza KO, archivio a parte). */
  portals: Array<{
    portale: string; importo: number; contratti: number; energiaImporto: number; energia: number; luce: number; gas: number;
    ridImporto: number; rid: number; altroImporto: number; altro: number; dal: string | null; al: string | null; archivioImporto: number; archivio: number;
  }>;
  plans: Array<{ id: number; gestore: string; profilo: string | null; tipologia: string | null; offerta: string | null; livello: string | null; importo: number | null; importoText: string | null; hasPdf: number; syncedAt: string; origin: string }>;
}

/** Importi e piani arrivati dal portale: si ricaricano da soli dopo ogni aggiornamento. Con `origin` gli importi sono di quell'affiliazione, qualunque sia la scelta in alto. */
export function useCommissions(origin?: string) {
  const { lastFinishedAt } = usePortal();
  const [data, setData] = useState<CommissionsData | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    api<CommissionsData>('/api/portal/commissions', origin ? { headers: { 'X-Wattly-Scope': origin } } : {}).then((d) => { setData(d); setError(''); }).catch((e) => setError((e as Error).message));
  };
  useEffect(load, [lastFinishedAt, origin]);
  return { data, error, load };
}
