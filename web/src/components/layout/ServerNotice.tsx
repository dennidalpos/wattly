import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';
import { DATA_RESTORED_EVENT, RESTARTING_EVENT, SERVER_LOST_EVENT, serverInstance } from '../../api/client';
import { tr } from '../../i18n';
import { Button, Dialog, useToast } from '../ui';
import { useTopDialog } from '../ui/Dialog';

/** Una chiusura lenta (richieste, modelli PDF) dura quasi un minuto, un avvio su un PC lento altrettanto. */
const LIMIT_MS = 120_000;

/**
 * Che cosa si vede quando il server non risponde.
 * Chi ha chiesto il riavvio ha un avviso a tutta pagina: aspetta il server nuovo, non quello che si sta ancora chiudendo, e ricarica,
 * così arrivano anche i file di una versione nuova. Per tutti gli altri solo una striscia in alto, che va via da sola: la pagina
 * resta com'è con quello che si sta scrivendo, e la sessione vale anche con il server nuovo. Se intanto è stata ripristinata una copia lo
 * si dice, senza ricaricare da soli: chi stava scrivendo può prima ricopiarsi il testo.
 */
export function ServerNotice() {
  const [state, setState] = useState<'ok' | 'lost' | 'restarting' | 'late' | 'restored'>('ok');
  const toast = useToast();
  const dialog = useTopDialog();

  useEffect(() => {
    let timer: number | undefined;
    let stopped = false;
    let polling = false;
    let lost = false;
    /** Il server a cui si è chiesto di riavviarsi, e quando. */
    let old = '';
    let since = 0;
    const poll = async () => {
      const now = await serverInstance();
      if (stopped) return;
      if (old) {
        if (now && now !== old) { window.location.reload(); return; }
        if (Date.now() - since > LIMIT_MS) setState('late');
      } else if (now) {
        polling = false;
        if (lost) { lost = false; setState((s) => (s === 'restored' ? s : 'ok')); toast.success(tr('Wattly risponde di nuovo.')); }
        return;
      } else {
        lost = true;
        setState((s) => (s === 'restored' ? s : 'lost'));
      }
      timer = window.setTimeout(poll, 1000);
    };
    // Una richiesta può non riuscire anche per altro: prima di dirlo si chiede al server
    const start = () => { if (!polling) { polling = true; void poll(); } };
    const onRestart = (e: Event) => {
      old = (e as CustomEvent<string>).detail;
      since = Date.now();
      setState('restarting');
      start();
    };
    const onRestored = () => { if (!old) setState('restored'); };
    window.addEventListener(DATA_RESTORED_EVENT, onRestored);
    window.addEventListener(SERVER_LOST_EVENT, start);
    window.addEventListener(RESTARTING_EVENT, onRestart);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener(DATA_RESTORED_EVENT, onRestored);
      window.removeEventListener(SERVER_LOST_EVENT, start);
      window.removeEventListener(RESTARTING_EVENT, onRestart);
    };
  }, [toast]);

  if (state === 'ok') return null;
  if (state === 'lost') return createPortal(
    <div role="status" className="fixed top-0 inset-x-0 z-[60] px-4 py-2 text-center text-xs font-medium bg-amber-50 border-b border-amber-200 text-amber-900 pointer-events-none">
      {tr('Wattly non risponde: forse si sta riavviando. Lascia aperta la pagina: quello che hai scritto resta qui.')}
    </div>, dialog ?? document.body);
  if (state === 'restored') return createPortal(
    <div role="alert" className="fixed top-0 inset-x-0 z-[60] px-4 py-2 flex flex-wrap items-center justify-center gap-2 text-xs font-medium bg-amber-50 border-b border-amber-200 text-amber-900">
      <span>{tr('I dati di Wattly sono stati ripristinati da una copia. Se stavi scrivendo, ricopiati il testo, poi ricarica la pagina ed entra di nuovo.')}</span>
      <Button size="sm" onClick={() => window.location.reload()}>{tr('Ricarica')}</Button>
    </div>, dialog ?? document.body);
  return (
    <Dialog onClose={() => undefined} role="alertdialog" aria-labelledby="restart-title" className="m-0 w-screen h-dvh max-w-none max-h-none bg-page text-slate-900">
      <div className="min-h-full flex items-center justify-center p-6">
        <div className="max-w-md space-y-3 text-center text-sm">
          <Loader2 className="w-8 h-8 mx-auto animate-spin text-brand" aria-hidden="true" />
          <h2 id="restart-title" className="text-lg font-semibold">{state === 'late' ? tr('Wattly non è ancora ripartito') : tr('Wattly si sta riavviando…')}</h2>
          <p className="text-slate-600">
            {state === 'late'
              ? tr('Vai al PC su cui gira. Se la finestra di Wattly è chiusa, riaprilo come fai di solito; se è aperta, leggi che cosa dicono le ultime righe.')
              : tr('Di solito bastano pochi secondi.')}{' '}
            {tr('Questa pagina si ricarica da sola appena Wattly risponde.')}
          </p>
        </div>
      </div>
    </Dialog>
  );
}
