import { useEffect, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { validatePIVA } from '@shared/validators';
import { api } from '../../api/client';
import { tr } from '../../i18n';
import { Button } from '../ui';

interface ViesResult { found: boolean; name: string | null; address: string | null }

/** Verifica della partita IVA nel VIES (Commissione europea), solo quando si preme il pulsante. */
export function ViesCheck({ value }: { value: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ViesResult | null>(null);
  const [error, setError] = useState('');
  const pivaValid = Boolean(value.trim()) && validatePIVA(value).ok;
  useEffect(() => { setResult(null); setError(''); }, [value]);
  const check = async () => {
    setBusy(true); setError(''); setResult(null);
    try { setResult(await api<ViesResult>('/api/utils/vies', { method: 'POST', body: JSON.stringify({ vatNumber: value }) })); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="mt-1 text-xs">
      <Button variant="link" onClick={() => void check()} disabled={busy || !pivaValid} title={tr('Invia il solo numero al VIES, l\'archivio della Commissione europea')}>
        {busy ? tr('Verifica in corso…') : tr('Verifica sul VIES')}
      </Button>
      <div role="status">
        {result?.found && (
          <p className="mt-1 text-emerald-800 inline-flex items-start gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-700" aria-hidden="true" />
            <span>
              <b>{tr('Attiva nel VIES')}</b>
              {[result.name, result.address].filter(Boolean).map((x) => <span key={x} className="block">{x}</span>)}
            </span>
          </p>
        )}
        {result && !result.found && (
          <p className="mt-1 text-slate-700">{tr('Non è nel VIES. Ci sono solo le partite IVA abilitate agli scambi con l\'estero: può essere valida lo stesso.')}</p>
        )}
        {error && (
          <p className="mt-1 text-rose-700 inline-flex items-start gap-1">
            <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600" aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
      </div>
    </div>
  );
}
