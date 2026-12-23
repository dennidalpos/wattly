import React, { createContext, lazy, Suspense, useContext, useEffect, useId, useMemo, useState } from 'react';
import { ExternalLink, MapPin, X } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Dialog, IconButton, LoadError, Notice, PageSkeleton } from './ui';
import { tr } from '../i18n';

const LeafletMap = lazy(() => import('./LeafletMap'));

export interface Position { lat: number; lon: number; precision: 'civico' | 'via' | 'comune' | null }
export const locateAddress = (address: string): Promise<Position | null> =>
  api<{ position: Position | null }>('/api/map/locate', { method: 'POST', body: JSON.stringify({ address }) }).then((r) => r.position);

const MapContext = createContext<(address: string) => void>(() => {});

/** Finestra con la mappa di un indirizzo, aperta dall'icona accanto agli indirizzi. */
export function AddressMapProvider({ children }: { children: React.ReactNode }) {
  const [address, setAddress] = useState('');
  return (
    <MapContext.Provider value={setAddress}>
      {children}
      {address && <AddressMapDialog address={address} onClose={() => setAddress('')} />}
    </MapContext.Provider>
  );
}

function AddressMapDialog({ address, onClose }: { address: string; onClose: () => void }) {
  const [pos, setPos] = useState<Position | null | undefined>(undefined);
  const [error, setError] = useState('');
  const titleId = useId();
  const load = () => { setError(''); setPos(undefined); locateAddress(address).then(setPos).catch((e) => setError((e as Error).message)); };
  useEffect(load, [address]);
  const points = useMemo(() => (pos ? [{ key: address, label: address, ...pos }] : []), [pos, address]);
  return (
    <Dialog onClose={onClose} aria-labelledby={titleId} className="m-auto w-[min(56rem,calc(100vw-1.5rem))] max-h-[calc(100dvh-1.5rem)] rounded-lg bg-white text-slate-900 shadow-2xl backdrop:bg-slate-900/40">
      <div className="flex items-start gap-3 px-4 py-3 border-b border-line">
        <h2 id={titleId} className="flex-1 min-w-0 text-sm font-semibold break-words">{address}</h2>
        <IconButton label={tr('Chiudi')} onClick={onClose}><X className="w-4 h-4" /></IconButton>
      </div>
      <div className="p-4 space-y-3 text-xs">
        {error ? <LoadError message={error} onRetry={load} />
          : pos === undefined ? <PageSkeleton label={tr('Cerco l\'indirizzo…')} />
            : pos === null ? <Notice tone="warning">{tr('OpenStreetMap non trova questo indirizzo: controlla via e comune.')}</Notice>
              : (
                <>
                  {pos.precision === 'comune' && <Notice tone="warning">{tr('La via non è stata trovata: il punto indica solo il comune.')}</Notice>}
                  {pos.precision === 'via' && <Notice>{tr('Il civico non è stato trovato: il punto indica solo la via.')}</Notice>}
                  <Suspense fallback={<PageSkeleton />}><LeafletMap points={points} className="h-[min(26rem,60vh)] rounded-md border border-line" /></Suspense>
                  <a href={`https://www.openstreetmap.org/?mlat=${pos.lat}&mlon=${pos.lon}#map=17/${pos.lat}/${pos.lon}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand underline">{tr('Apri in OpenStreetMap')} <ExternalLink className="w-3 h-3" aria-hidden="true" /></a>
                </>
              )}
        <p className="text-muted">{tr('A OpenStreetMap si invia solo l\'indirizzo, mai nomi o codici.')}</p>
      </div>
    </Dialog>
  );
}

/** Icona accanto a un indirizzo; assente se la mappa è spenta o se manca il comune. */
export function MapButton({ address, labelled = false }: { address?: string | null; labelled?: boolean }) {
  const open = useContext(MapContext);
  const { org } = useAuth();
  if (!org.mapsEnabled || !address || !/, .|\(\w\w\)$|^\d{5} /.test(address)) return null;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); open(address); }}
      title={tr('Mostra sulla mappa')}
      aria-label={labelled ? undefined : tr('Mostra sulla mappa: {{address}}', { address })}
      className="inline-flex shrink-0 items-center gap-1 rounded p-0.5 max-md:p-2 align-middle text-xs font-semibold text-brand hover:bg-sky-100 cursor-pointer focus-visible:outline-2 focus-visible:outline-sky-600"
    >
      <MapPin className="w-3.5 h-3.5" aria-hidden="true" />{labelled && tr('Mostra sulla mappa')}
    </button>
  );
}
