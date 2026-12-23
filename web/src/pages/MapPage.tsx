import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MapPinned } from 'lucide-react';
import { api } from '../api/client';
import { locateAddress, type Position } from '../components/AddressMap';
import type { MapPoint } from '../components/LeafletMap';
import { useConfirm } from '../components/ConfirmDialog';
import { Button, buttonClass, cardClass, EmptyState, LoadError, Notice, PageHeader, PageSkeleton, SearchInput } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { tr } from '../i18n';

const LeafletMap = lazy(() => import('../components/LeafletMap'));

interface Supply { clientId: number; clientName: string; commodity: string; code: string | null }
interface Place extends Partial<Position> { key: string; address: string; state: 'trovato' | 'assente' | 'da_cercare'; supplies: Supply[] }

/** Tutte le forniture sulla mappa. Gli indirizzi mai cercati partono, uno al secondo, solo dopo la conferma. */
export function MapPage() {
  const { org } = useAuth();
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
      key, lat: list[0].lat!, lon: list[0].lon!, count: list.length,
      // Più indirizzi insieme: vale il meno preciso
      precision: (['comune', 'via', 'civico'] as const).find((x) => list.some((p) => (p.precision ?? 'via') === x)),
      label: list.length > 1 ? tr('{{n}} indirizzi', { n: list.length }) : list[0].address,
      popup: () => {
        const el = document.createElement('div');
        for (const p of list) {
          const title = el.appendChild(document.createElement('div'));
          title.className = 'map-address';
          title.textContent = p.address;
          if (p.precision !== 'civico') {
            const where = el.appendChild(document.createElement('div'));
            where.className = 'map-place';
            where.textContent = p.precision === 'comune' ? tr('Punto sul comune: via non trovata') : tr('Punto sulla via: civico non trovato');
          }
          for (const s of p.supplies) {
            const a = el.appendChild(document.createElement('a'));
            a.className = 'map-client';
            a.href = `/clienti/${s.clientId}/utenze`;
            a.textContent = [s.clientName, tr(s.commodity), s.code].filter(Boolean).join(' · ');
            a.onclick = (e) => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); void navigate(`/clienti/${s.clientId}/utenze`); };
          }
        }
        return el;
      }
    }));
  }, [shown, navigate]);

  if (!org.mapsEnabled) return <EmptyState title={tr('La mappa è spenta')} description={tr('Un amministratore può accenderla in Impostazioni → Organizzazione.')} />;
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!places) return <PageSkeleton />;

  const never = places.filter((p) => p.state === 'da_cercare');
  // Trovati prima che si distinguesse tra civico e via
  const again = places.filter((p) => p.state === 'trovato' && !p.precision);
  const todo = [...never, ...again];
  const absent = shown.filter((p) => p.state === 'assente');
  const searchAll = async () => {
    const ok = await confirm({
      title: tr('Cercare {{n}} indirizzi?', { n: todo.length }),
      message: tr('Gli indirizzi vengono inviati a OpenStreetMap uno al secondo, senza nomi né codici. Le posizioni restano salvate e non si richiedono più. Durata: circa {{m}} minuti, tenendo aperta questa pagina.', { m: Math.max(1, Math.ceil(todo.length * 1.5 / 60)) }),
      confirmLabel: tr('Cerca gli indirizzi')
    });
    if (!ok) return;
    stop.current = false;
    setSearchError('');
    for (let i = 0; i < todo.length && !stop.current; i++) {
      setProgress({ done: i, total: todo.length });
      try {
        const pos = await locateAddress(todo[i].address);
        setPlaces((list) => list!.map((p) => (p.key === todo[i].key ? { ...p, ...pos, state: pos ? 'trovato' : 'assente' } : p)));
      } catch (e) { setSearchError((e as Error).message); break; }
    }
    setProgress(null);
  };

  return (
    <div className="space-y-4">
      <PageHeader title={tr('Mappa')} info={tr('Le forniture dei tuoi clienti. Il numero dice quanti indirizzi stanno nello stesso punto.')} subtitle={tr('{{n}} indirizzi sulla mappa', { n: shown.filter((p) => p.state === 'trovato').length })} />
      {places.length === 0 ? (
        <EmptyState title={tr('Nessuna fornitura con un indirizzo')} description={tr('Qui compaiono le utenze dei clienti con almeno il comune di fornitura.')} action={<Link to="/clienti" className={buttonClass('primary')}>{tr('Vai ai clienti')}</Link>} />
      ) : (
        <>
          {progress ? (
            <div role="status" className={`${cardClass} p-3 flex flex-wrap items-center gap-3 text-xs`}>
              <progress className="flex-1 min-w-40" max={progress.total} value={progress.done} aria-label={tr('Ricerca degli indirizzi')} />
              <span className="tabular-nums">{tr('{{done}} di {{total}}', progress)}</span>
              <Button size="xs" onClick={() => { stop.current = true; }}>{tr('Ferma')}</Button>
            </div>
          ) : todo.length > 0 && (
            <Notice className="flex flex-wrap items-center justify-between gap-3">
              <span>
                {never.length > 0 && tr('{{n}} indirizzi non sono ancora stati cercati.', { n: never.length })}{never.length > 0 && again.length > 0 && ' '}
                {again.length > 0 && tr('Per {{n}} indirizzi non si sa se il punto è il civico o solo la via: vanno cercati di nuovo.', { n: again.length })}
              </span>
              <Button size="xs" variant="primary" onClick={() => void searchAll()} icon={<MapPinned className="w-3.5 h-3.5" />}>{tr('Cerca gli indirizzi')}</Button>
            </Notice>
          )}
          {searchError && <Notice tone="error">{searchError}</Notice>}
          <div className="max-w-md"><SearchInput label={tr('Cerca sulla mappa')} placeholder={tr('Cerca cliente, POD/PDR, indirizzo...')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <Suspense fallback={<PageSkeleton />}><LeafletMap points={points} focus={!q.trim()} className="h-[65vh] min-h-80 rounded-lg border border-line" /></Suspense>
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
            {([['civico', tr('Civico')], ['via', tr('Solo la via')], ['comune', tr('Solo il comune')]] as const).map(([k, label]) => (
              <li key={k} className="inline-flex items-center gap-2"><span aria-hidden="true" className={`keep-colors map-dot map-dot-${k}`} />{label}</li>
            ))}
          </ul>
          {(absent.length > 0 || without > 0) && (
            <details className={`${cardClass} text-xs`}>
              <summary className="cursor-pointer px-4 py-2.5 font-medium">{tr('Fuori dalla mappa: {{n}}', { n: absent.length + without })}</summary>
              <ul className="border-t border-line divide-y divide-line">
                {absent.map((p) => <li key={p.key} className="px-4 py-1.5">{p.address} · {p.supplies.map((s, i) => <span key={i}>{i > 0 && ', '}<Link to={`/clienti/${s.clientId}/utenze`} className="text-brand underline">{s.clientName}</Link></span>)}</li>)}
                {without > 0 && <li className="px-4 py-1.5">{tr('Utenze senza comune: {{n}}.', { n: without })} <Link to="/da-sanare" className="text-brand underline">{tr('Vedi Da sanare')}</Link></li>}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
