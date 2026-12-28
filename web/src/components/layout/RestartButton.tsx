import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { api, RESTARTING_EVENT } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { tr } from '../../i18n';
import { Button, useToast } from '../ui';
import { useConfirm } from '../ui/ConfirmDialog';

/** «Riavvia Wattly», solo per il ruolo Amministratore: lo stesso controllo è sul server. Poi se ne occupa ServerNotice. */
export function RestartButton() {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();
  if (user?.role !== 'admin') return null;

  const restart = async () => {
    const ok = await confirm({
      title: tr('Riavviare Wattly?'),
      message: tr('Tutti, anche i colleghi collegati, perdono la connessione per qualche secondo. I dati salvati restano e non serve rientrare. Se qualcuno sta scrivendo, avvisalo di non chiudere la pagina.'),
      confirmLabel: tr('Riavvia')
    });
    if (!ok) return;
    setBusy(true);
    try {
      const { instance } = await api<{ instance: string }>('/api/system/restart', { method: 'POST' });
      window.dispatchEvent(new CustomEvent(RESTARTING_EVENT, { detail: instance }));
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return <Button loading={busy} icon={<RotateCcw className="w-4 h-4" aria-hidden="true" />} onClick={() => void restart()}>{tr('Riavvia Wattly')}</Button>;
}
