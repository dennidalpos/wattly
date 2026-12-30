import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MapPinned, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import { locateAddress, type Kind, type Position } from '../components/address/AddressMap';
import type { MapPoint } from '../components/address/LeafletMap';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { Button, buttonClass, cardClass, EmptyState, InfoTip, LoadError, Notice, PageSkeleton, SearchInput } from '../components/ui';
import { HubHeader } from '../components/layout/TabHub';
import { tr } from '../i18n';

const LeafletMap = lazy(() => import('../components/address/LeafletMap'));

interface Supply { clientId: number; clientName: string; clientType: string; commodity: string; code: string | null; /** L'utenza non ha un indirizzo suo */ inherited: 'residenza' | 'sede' | null }
interface Place extends Partial<Position> { key: string; address: string; state: 'trovato' | 'assente' | 'da_cercare'; /** Da cercare con l'aggiornamento veloce */ quick: boolean; supplies: Supply[] }

const kindOf = (list: Place[]): Kind => {
  const types = list.flatMap((p) => p.supplies.map((s) => s.clientType));
  return !types.includes('PRIVATE') ? 'aziende' : types.every((t) => t === 'PRIVATE') ? 'privati' : 'misti';
};
const TYPE_LABEL: Record<string, string> = { PRIVATE: tr('Privato'), BUSINESS: tr('Azienda'), CONDOMINIUM: tr('Condominio') };
const INHERITED_LABEL = { residenza: tr('Indirizzo della residenza del cliente'), sede: tr('Indirizzo della sede del cliente') };

/** Tutte le forniture sulla mappa. Le ricerche partono, una al secondo, solo dopo la conferma. */
export function MapPage() {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [without, setWithout] = useState(0);
  const [error, setError] = useState('');
  const [searchError, setSearchError] = useState('');
  const [q, setQ] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const stop = useRef(false);

  const load = () => {
    setError('');
    api<{ places: Place[]; withoutAddress: number }>('/api/map/supplies').then((r) => { setPlaces(r.places); setWithout(r.withoutAddress); }).catch((e) => setError((e as Error).message));
  };
  // Cambiando pagina la ricerca si ferma: si riprende da dove era arrivata
  useEffect(() => { stop.current = false; load(); return () => { stop.current = true; }; }, []);

  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (places ?? []).filter((p) => !n || p.address.toLowerCase().includes(n) || p.supplies.some((s) => `${s.clientName} ${s.code || ''}`.toLowerCase().includes(n)));
  }, [places, q]);

  const points = useMemo<MapPoint[]>(() => {
    // Più indirizzi nello stesso punto (es. solo il comune) stanno in un segno solo
    const at = new Map<string, Place[]>();
    for (const p of shown) if (p.state === 'trovato') { const k = `${p.lat},${p.lon}`; at.set(k, [...(at.get(k) || []), p]); }
    return [...at].map(([key, list]) => ({
      key, lat: list[0].lat!, lon: list[0].lon!, count: list.length, kind: kindOf(list),
      // Più indirizzi insieme: vale il meno preciso
      precision: (['comune', 'via', 'civico'] as const).find((x) => list.some((p) => (p.precision ?? 'via') === x)),
      label: list.length > 1 ? tr('{{n}} indirizzi', { n: list.length }) : list[0].address,
      popup: () => {
        const el = document.createElement('div');
        for (const p of list) {
          const title = el.appendChild(document.createElement('div'));
          title.className = 'map-address';
          title.textContent = p.address;
          if (p.precision !== 'civico' || p.source === 'manuale') {
            const where = el.appendChild(document.createElement('div'));
            where.className = 'map-place';
            where.textContent = p.source === 'manuale' ? tr('Punto messo a mano') : p.precision === 'comune' ? tr('Punto sul comune: via non trovata') : tr('Punto sulla via: civico non trovato');
          }
          for (const s of p.supplies) {
            const a = el.appendChild(document.createElement('a'));
            a.className = 'map-client';
            a.href = `/clienti/${s.clientId}/utenze`;
            a.textContent = [s.clientName, TYPE_LABEL[s.clientType], tr(s.commodity), s.code, s.inherited && INHERITED_LABEL[s.inherited]].filter(Boolean).join(' · ');
            a.onclick = (e) => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); void navigate(`/clienti/${s.clientId}/utenze`); };
          }
        }
        return el;
      }
    }));
  }, [shown, navigate]);

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!places) return <PageSkeleton />;

  const never = places.filter((p) => p.state === 'da_cercare').length;
  const quick = places.filter((p) => p.quick);
  // Il punto messo a mano non si ricontrolla
  const all = places.filter((p) => p.source !== 'manuale');
  const absent = shown.filter((p) => p.state === 'assente');
  const update = async (todo: Place[], full: boolean) => {
    const minutes = Math.max(1, Math.ceil(todo.length * 1.5 / 60));
    const ok = await confirm({
      title: full ? tr('Ricontrollare tutti i {{n}} indirizzi?', { n: todo.length }) : tr('Cercare {{n}} indirizzi?', { n: todo.length }),
      message: `${tr('Gli indirizzi vengono inviati a OpenStreetMap uno al secondo, senza nomi né codici. Durata: circa {{m}} minuti, tenendo aperta questa pagina.', { m: minutes })} ${full ? tr('I punti messi a mano non cambiano. OpenStreetMap chiede di non ripetere spesso le stesse ricerche: usalo solo se serve.') : tr('Quelli già trovati al civico esatto si saltano.')}`,
      confirmLabel: full ? tr('Ricontrolla tutto') : tr('Cerca gli indirizzi')
    });
    if (!ok) return;
    stop.current = false;
    setSearchError('');
    for (let i = 0; i < todo.length && !stop.current; i++) {
      setProgress({ done: i, total: todo.length });
      try {
        const pos = (await locateAddress(todo[i].address, true)).position;
        setPlaces((list) => list!.map((p) => (p.key === todo[i].key ? { ...p, ...pos, quick: false, state: pos ? 'trovato' : 'assente' } : p)));
      } catch (e) { setSearchError((e as Error).message); break; }
    }
    setProgress(null);
  };

  return (
    <div className="space-y-4">
      <HubHeader info={tr('Le forniture dei tuoi clienti. Il numero dice quanti indirizzi stanno nello stesso punto.')} subtitle={tr('{{n}} indirizzi sulla mappa', { n: shown.filter((p) => p.state === 'trovato').length })} />
      {places.length === 0 ? (
        <EmptyState title={tr('Nessuna fornitura con un indirizzo')} description={tr('Qui compaiono le forniture dei clienti con almeno il comune.')} action={<Link to="/clienti" className={buttonClass('primary')}>{tr('Vai ai clienti')}</Link>} />
      ) : (
        <>
          {progress ? (
            <div role="status" className={`${cardClass} p-3 flex flex-wrap items-center gap-3 text-xs`}>
              <progress className="flex-1 min-w-40" max={progress.total} value={progress.done} aria-label={tr('Ricerca degli indirizzi')} />
              <span className="tabular-nums">{tr('{{done}} di {{total}}', progress)}</span>
              <Button size="xs" onClick={() => { stop.current = true; }}>{tr('Ferma')}</Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <Button variant={quick.length ? 'primary' : 'secondary'} disabled={!quick.length} onClick={() => void update(quick, false)} icon={<MapPinned className="w-3.5 h-3.5" />}>{tr('Aggiornamento veloce ({{n}})', { n: quick.length })}</Button>
              <Button disabled={!all.length} onClick={() => void update(all, true)} icon={<RefreshCw className="w-3.5 h-3.5" />}>{tr('Aggiornamento completo ({{n}})', { n: all.length })}</Button>
              <InfoTip about={tr('Aggiornamenti della mappa')}>{tr('Veloce: indirizzi mai cercati, e quelli non esatti fermi da oltre 30 giorni. Completo: ricontrolla tutti gli indirizzi, tranne i punti messi a mano.')}</InfoTip>
              <span className="text-muted">{never > 0 ? tr('{{n}} indirizzi non sono ancora stati cercati.', { n: never }) : quick.length === 0 ? tr('Tutti gli indirizzi sono aggiornati.') : ''}</span>
            </div>
          )}
          {searchError && <Notice tone="error">{searchError}</Notice>}
          <div className="max-w-md"><SearchInput label={tr('Cerca sulla mappa')} placeholder={tr('Cerca cliente, POD/PDR, indirizzo...')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <Suspense fallback={<PageSkeleton />}><LeafletMap points={points} className="h-[65vh] min-h-80 rounded-lg border border-line" /></Suspense>
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
            {([['privati', 'civico', tr('Privati')], ['aziende', 'civico', tr('Aziende e condomini')], ['misti', 'civico', tr('Entrambi')], ['altro', 'civico', tr('Civico esatto')], ['altro', 'via', tr('Solo la via')], ['altro', 'comune', tr('Solo il comune')]] as const).map(([kind, precision, label]) => (
              <li key={label} className="inline-flex items-center gap-2"><span aria-hidden="true" className={`keep-colors map-dot map-dot-${kind} map-dot-${precision}`} />{label}</li>
            ))}
          </ul>
          {(absent.length > 0 || without > 0) && (
            <details className={`${cardClass} text-xs`}>
              <summary className="cursor-pointer px-4 py-2.5 font-medium">{tr('Fuori dalla mappa: {{n}}', { n: absent.length + without })}</summary>
              <ul className="border-t border-line divide-y divide-line">
                {absent.map((p) => <li key={p.key} className="px-4 py-1.5">{p.address} · {p.supplies.map((s, i) => <span key={i}>{i > 0 && ', '}<Link to={`/clienti/${s.clientId}/utenze`} className="text-brand underline">{s.clientName}</Link>{s.inherited && ` (${INHERITED_LABEL[s.inherited]})`}</span>)}</li>)}
                {without > 0 && <li className="px-4 py-1.5">{tr('Forniture senza comune: {{n}}.', { n: without })} <Link to="/clienti/da-sistemare" className="text-brand underline">{tr('Vedi Da sistemare')}</Link></li>}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
