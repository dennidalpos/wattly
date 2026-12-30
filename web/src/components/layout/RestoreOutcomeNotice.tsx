import { useEffect, useState } from 'react';
import { api, AUTOMATICS_RESUMED_EVENT } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';
import { fmtDateTime } from '../../lib/format';
import { Button, Notice, useToast } from '../ui';

interface Outcome {
  ok: boolean; at: string; by: string; folder: string; copy: string; aside: string | null; safety: string | null; reason: string | null;
  modulesOff: string[]; passwords: 'ok' | 'unreadable' | 'none'; seen: boolean;
}

/** Com'è andato l'ultimo ripristino, su ogni pagina finché un amministratore non dice di averlo letto: solo allora ripartono avvisi e letture. */
export function RestoreOutcomeNotice() {
  const { user } = useAuth();
  const { hasPortals } = usePortal();
  const [state, setState] = useState<{ last: Outcome | null; waiting: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const admin = user?.role === 'admin';

  useEffect(() => {
    if (admin) api<{ last: Outcome | null; waiting: boolean }>('/api/system/restore').then(setState).catch(() => undefined);
  }, [admin]);

  const last = state?.last;
  if (!admin || !last || last.seen) return null;

  const read = async () => {
    setBusy(true);
    try { await api('/api/system/restore/seen', { method: 'POST' }); setState(null); window.dispatchEvent(new Event(AUTOMATICS_RESUMED_EVENT)); } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Notice
      tone={last.ok ? 'success' : 'error'} className="mb-4" role={last.ok ? 'status' : 'alert'}
      title={last.ok ? tr('Copia ripristinata il {{at}}', { at: fmtDateTime(last.at) }) : tr('Ripristino non riuscito: i dati sono quelli di prima')}
    >
      <ul className="mt-1.5 space-y-1 list-disc pl-5 wrap-anywhere">
        <li>{tr('Copia {{copy}} della cartella {{folder}}, chiesta da {{by}}.', { copy: last.copy, folder: last.folder, by: last.by })}</li>
        {last.aside && <li>{tr('I dati di prima sono accanto a quelli in uso, nella cartella {{aside}}. Verrà eliminata automaticamente quando clicchi «Ho letto» (resta comunque la copia di sicurezza nella cartella backup).', { aside: last.aside })}</li>}
        {last.ok && last.safety && <li>{tr('Per tornare indietro ripristina {{safety}}, la copia fatta appena prima: è nella cartella impostata per le copie di sicurezza.', { safety: last.safety })}</li>}
        {last.ok && <li>{tr('Anche il registro delle attività è quello della copia: ciò che è stato fatto dopo è nella copia fatta appena prima.')}</li>}
        {last.reason && <li>{tr('Motivo: {{reason}}', { reason: last.reason })}</li>}
        {last.ok && last.passwords === 'unreadable' && <li>{hasPortals ? tr('Le password salvate dei portali e della posta non si leggono, perché manca la loro chiave: vanno inserite di nuovo.') : tr('Le password salvate non si leggono, perché manca la loro chiave: vanno inserite di nuovo.')}</li>}
        {last.ok && last.modulesOff.length > 0 && <li>{tr('Moduli spenti perché non sono uguali a quelli accesi prima: {{names}}. Riaccendili in Impostazioni → Moduli solo se sai da dove arrivano.', { names: last.modulesOff.join(', ') })}</li>}
        {state.waiting && <li>{hasPortals ? tr('Gli avvisi email e le letture automatiche dei portali sono fermi: con i dati di qualche giorno fa manderebbero di nuovo avvisi già mandati. Ripartono con il pulsante qui sotto.') : tr('Gli avvisi email sono fermi: con i dati di qualche giorno fa manderebbero di nuovo avvisi già mandati. Ripartono con il pulsante qui sotto.')}</li>}
      </ul>
      <div className="mt-2"><Button size="sm" loading={busy} onClick={() => void read()}>{!state.waiting ? tr('Ho letto') : hasPortals ? tr('Ho letto: fai ripartire avvisi e letture') : tr('Ho letto: fai ripartire gli avvisi')}</Button></div>
    </Notice>
  );
}

/** Nelle pagine di ciò che un ripristino ha fermato: perché non parte e chi lo fa ripartire. */
export function PausedNotice({ title }: { title: string }) {
  const [resumed, setResumed] = useState(false);
  useEffect(() => {
    const onResumed = () => { setResumed(true); };
    window.addEventListener(AUTOMATICS_RESUMED_EVENT, onResumed);
    return () => { window.removeEventListener(AUTOMATICS_RESUMED_EVENT, onResumed); };
  }, []);
  if (resumed) return null;
  return <Notice tone="warning" title={title}>{tr('Riparte quando un Amministratore preme «Ho letto» nell\'avviso sul ripristino, in alto in ogni sua pagina. A mano si può già usare.')}</Notice>;
}
