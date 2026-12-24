import React, { createContext, lazy, Suspense, useCallback, useContext, useEffect, useId, useMemo, useState } from 'react';
import { ExternalLink, MapPin, X } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { Button, Dialog, IconButton, LoadError, Notice, PageSkeleton, useToast } from '../ui';
import { tr } from '../../i18n';

const LeafletMap = lazy(() => import('./LeafletMap'));

export interface Position { lat: number; lon: number; precision: 'civico' | 'via' | 'comune' | null; source?: 'servizio' | 'manuale' }
/** Chi c'è a un indirizzo: privati, aziende e condomini, o entrambi. */
export type Kind = 'privati' | 'aziende' | 'misti';
interface Located { position: Position | null; kind: Kind | null }
export const locateAddress = (address: string, refresh = false): Promise<Located> =>
  api<Located>('/api/map/locate', { method: 'POST', body: JSON.stringify({ address, refresh }) });
const putPosition = (address: string, at: { lat: number; lon: number } | null) =>
  api<{ position: Position | null }>('/api/map/position', { method: 'PUT', body: JSON.stringify({ address, ...at }) }).then((r) => r.position);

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
  const [kind, setKind] = useState<Kind | null>(null);
  const [error, setError] = useState('');
  // Punto in spostamento: si salva solo con Conferma
  const [draft, setDraft] = useState<{ lat: number; lon: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const titleId = useId();
  const load = () => { setError(''); setPos(undefined); setDraft(null); locateAddress(address).then((r) => { setPos(r.position); setKind(r.kind); }).catch((e) => setError((e as Error).message)); };
  useEffect(load, [address]);
  const points = useMemo(() => {
    const at = draft ?? pos;
    return at ? [{ key: address, label: address, kind, precision: draft ? 'civico' as const : pos?.precision, lat: at.lat, lon: at.lon }] : [];
  }, [pos, draft, address, kind]);
  const save = async (at: { lat: number; lon: number } | null) => {
    setBusy(true);
    try {
      setPos(await putPosition(address, at));
      setDraft(null);
      toast.success(at ? tr('Punto salvato: le ricerche non lo cambieranno.') : tr('Tornato al punto di OpenStreetMap.'));
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const onMove = useCallback((lat: number, lon: number) => setDraft({ lat, lon }), []);
  return (
    <Dialog onClose={onClose} aria-labelledby={titleId} className="m-auto w-[min(56rem,calc(100vw-1.5rem))] max-h-[calc(100dvh-1.5rem)] rounded-lg bg-white text-slate-900 shadow-2xl backdrop:bg-slate-900/40">
      <div className="flex items-start gap-3 px-4 py-3 border-b border-line">
        <h2 id={titleId} className="flex-1 min-w-0 text-sm font-semibold break-words">{address}</h2>
        <IconButton label={tr('Chiudi')} onClick={onClose}><X className="w-4 h-4" /></IconButton>
      </div>
      <div className="p-4 space-y-3 text-xs">
        {error ? <LoadError message={error} onRetry={load} />
          : pos === undefined ? <PageSkeleton label={tr('Cerco l\'indirizzo…')} />
            : (
              <>
                {pos === null && !draft && <Notice tone="warning">{tr('OpenStreetMap non trova questo indirizzo: controlla via e comune.')}</Notice>}
                {!draft && pos?.source === 'manuale' && <Notice>{tr('Punto messo a mano: le ricerche non lo cambiano.')}</Notice>}
                {!draft && pos?.precision === 'comune' && <Notice tone="warning">{tr('La via non è stata trovata: il punto indica solo il comune.')}</Notice>}
                {!draft && pos?.precision === 'via' && <Notice>{tr('Il civico non è stato trovato: il punto indica solo la via.')}</Notice>}
                {draft && <Notice>{tr('Trascina il segno sul punto esatto, oppure selezionalo e usa le frecce (Maiusc per passi più lunghi). Poi conferma.')}</Notice>}
                {(pos || draft) && <Suspense fallback={<PageSkeleton />}><LeafletMap points={points} maxZoom={pos ? undefined : 6} onMove={draft ? onMove : undefined} className="h-[min(26rem,55vh)] rounded-md border border-line" /></Suspense>}
                <div className="flex flex-wrap items-center gap-3">
                  {draft ? (
                    <>
                      <Button variant="primary" disabled={busy} onClick={() => void save(draft)}>{tr('Conferma il punto')}</Button>
                      <Button disabled={busy} onClick={() => setDraft(null)}>{tr('Annulla')}</Button>
                    </>
                  ) : kind && (
                    <>
                      <Button onClick={() => setDraft(pos ? { lat: pos.lat, lon: pos.lon } : { lat: 42.5, lon: 12.5 })}>{tr('Sposta il segno')}</Button>
                      {pos?.source === 'manuale' && <Button variant="link" disabled={busy} onClick={() => void save(null)}>{tr('Torna al punto di OpenStreetMap')}</Button>}
                    </>
                  )}
                  {pos && !draft && <a href={`https://www.openstreetmap.org/?mlat=${pos.lat}&mlon=${pos.lon}#map=17/${pos.lat}/${pos.lon}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 tap-link font-semibold text-brand underline">{tr('Apri in OpenStreetMap')} <ExternalLink className="w-3 h-3" aria-hidden="true" /></a>}
                </div>
              </>
            )}
        <p className="text-muted">{tr('A OpenStreetMap si invia solo l\'indirizzo, mai nomi o codici.')}</p>
      </div>
    </Dialog>
  );
}

/** Indirizzo con la puntina accanto all'ultima parola: a capo non resta mai da sola. */
export function AddressText({ address }: { address: string }) {
  const cut = address.lastIndexOf(' ') + 1;
  return <>{address.slice(0, cut)}<span className="whitespace-nowrap">{address.slice(cut)} <MapButton address={address} /></span></>;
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
      className="inline-flex shrink-0 items-center gap-1 rounded p-1.25 -m-0.75 max-md:p-2 max-md:mx-0 max-md:-my-1.5 align-middle text-xs font-semibold text-brand hover:bg-sky-100 cursor-pointer focus-ring"
    >
      <MapPin className="w-3.5 h-3.5" aria-hidden="true" />{labelled && tr('Mostra sulla mappa')}
    </button>
  );
}
