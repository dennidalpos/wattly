import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api } from '../../api/client';
import { Button, buttonClass, SearchInput, SidePanel } from '../../components/ui';
import { tr } from '../../i18n';

interface Hit { id: number; displayName: string; codiceFiscale: string | null; partitaIva: string | null; podPdrList: string | null }

/** «Nuova pratica» fuori dalla scheda cliente: prima si sceglie il cliente, poi si apre il modulo nella sua scheda. Si apre anche con ?nuova=1. */
export function NewContractButton() {
  const [open, setOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const asked = params.get('nuova') === '1';
  useEffect(() => {
    if (!asked) return;
    setOpen(true);
    setParams((p) => { const next = new URLSearchParams(p); next.delete('nuova'); return next; }, { replace: true });
  }, [asked, setParams]);
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)} icon={<Plus className="w-4 h-4" aria-hidden="true" />}>{tr('Nuova pratica')}</Button>
      {open && <ChooseClient onClose={() => setOpen(false)} />}
    </>
  );
}

function ChooseClient({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  /** null finché la ricerca non ha risposto */
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [error, setError] = useState('');
  const q = query.trim();
  useEffect(() => {
    setHits(null); setError('');
    if (q.length < 2) return;
    let stale = false;
    const t = window.setTimeout(() => {
      api<{ clients: Hit[] }>(`/api/clients?q=${encodeURIComponent(q)}`)
        .then((r) => { if (!stale) setHits(r.clients.slice(0, 20)); })
        .catch((e) => { if (!stale) setError((e as Error).message); });
    }, 250);
    return () => { stale = true; window.clearTimeout(t); };
  }, [q]);
  const choose = useCallback((id: number) => { onClose(); void navigate(`/clienti/${id}/pratiche?nuova=1`); }, [navigate, onClose]);
  return (
    <SidePanel open title={tr('Nuova pratica')} subtitle={tr('Scegli il cliente: il modulo si apre nella sua scheda.')} onClose={onClose}
      footer={<><Link to="/clienti?nuovo=1" onClick={onClose} className={`${buttonClass('secondary')} mr-auto`}>{tr('Nuovo cliente')}</Link><Button onClick={onClose}>{tr('Annulla')}</Button></>}>
      <SearchInput label={tr('Cerca clienti')} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('Cerca per nome, CF, P.IVA, POD/PDR...')} />
      <div role="status" className="mt-2 text-xs text-muted">{error || (q.length < 2 ? tr('Scrivi almeno 2 caratteri.') : hits?.length === 0 ? tr('Nessun cliente trovato.') : '')}</div>
      <ul className="mt-2 divide-y divide-line">
        {hits?.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => choose(c.id)} className="block w-full cursor-pointer rounded px-2 py-2 text-left hover:bg-slate-50 focus-ring">
              <span className="block font-semibold text-slate-900">{c.displayName}</span>
              <span className="block truncate text-xs text-muted">{[c.codiceFiscale || c.partitaIva, c.podPdrList].filter(Boolean).join(' · ')}</span>
            </button>
          </li>
        ))}
      </ul>
    </SidePanel>
  );
}
