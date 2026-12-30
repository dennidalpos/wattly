import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { usePortal } from '../../context/PortalContext';

export interface CommissionsData {
  year: string;
  totals: { pagate: number; daFatturare: number; inLavorazione: number; perseKo: number; storni: number; pagateAnno: number };
  byMonth: Array<{ mese: string; righe: number; importo: number }>;
  bySupplier: Array<{ gestore: string; righe: number; pagate: number; daFatturare: number; inLavorazione: number; storni: number }>;
  reversals: Array<{ data: string | null; cliente: string | null; gestore: string | null; importo: number | null }>;
  /** Stati del portale scritti in un modo che non si conosce, contati in lavorazione. */
  unknownStates: Array<{ stato: string; righe: number }>;
  /** Totali contati come nella dashboard di ogni portale (pagato + da fatturare, senza KO né storni, archivio a parte). */
  portals: Array<{
    portale: string; importo: number; contratti: number; energiaImporto: number; energia: number; luce: number; gas: number;
    ridImporto: number; rid: number; altroImporto: number; altro: number; dal: string | null; al: string | null; archivioImporto: number; archivio: number;
  }>;
  plans: Array<{ id: number; gestore: string; profilo: string | null; tipologia: string | null; offerta: string | null; livello: string | null; importo: number | null; importoText: string | null; hasPdf: number; syncedAt: string; origin: string; agency: string; mandateId: number | null; mandateCode: string | null }>;
}

/** Importi e piani arrivati dal portale: si ricaricano da soli dopo ogni aggiornamento. Con `origin` gli importi sono di quell'affiliazione (`all`: di tutte), qualunque sia la scelta in alto. */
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
