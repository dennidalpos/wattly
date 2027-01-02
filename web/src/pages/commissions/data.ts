import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { useLatest } from '../../lib/useLatest';
import { usePortal } from '../../context/PortalContext';

export interface CommissionsData {
  year: string;
  totals: { pagate: number; daFatturare: number; inLavorazione: number; perseKo: number; storni: number; pagateAnno: number };
  byMonth: Array<{ mese: string; righe: number; importo: number }>;
  bySupplier: Array<{ gestore: string; righe: number; pagate: number; daFatturare: number; inLavorazione: number; storni: number }>;
  reversals: Array<{ data: string | null; cliente: string | null; gestore: string | null; importo: number | null }>;
  /** Stati del portale scritti in un modo che non si conosce, contati in lavorazione. */
  unknownStates: Array<{ stato: string; righe: number }>;
  /** Le stesse cifre divise per chi ha portato la pratica; `portal` null con `fromPortal`: un portale non in funzione. */
  bySource: Array<{ fromPortal: number; portal: string | null; rows: number; paid: number; toInvoice: number; inProgress: number; reversed: number }>;
  /** Pratiche con un importo fuori dai totali: scritte a mano su un mandato con portale, che il portale non ha ancora. */
  uncounted: Array<{ id: number; clientId: number; clientName: string; supplierName: string; portal: string; amount: number }>;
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
  const start = useLatest();
  const load = useCallback(() => {
    const isLast = start();
    api<CommissionsData>('/api/portal/commissions', origin ? { headers: { 'X-Wattly-Scope': origin } } : {})
      .then((d) => { if (isLast()) { setData(d); setError(''); } })
      .catch((e) => { if (isLast()) setError((e as Error).message); });
  }, [origin, start]);
  useEffect(load, [load, lastFinishedAt]);
  return { data, error, load };
}
