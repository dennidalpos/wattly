import React, { useRef, useState } from 'react';
import { ImageUp, Trash2 } from 'lucide-react';
import { api, fieldErrorOf } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { OrgLogo } from '../../components/layout/OrgLogo';
import { LOGO_TYPES, readLogoFile } from '../../lib/logo-file';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { Button, CardHeader, cardClass, useToast } from '../../components/ui';
import { tr } from '../../i18n';

export function LogoSection() {
  const { org, reloadOrg } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (orgLogo: string, done: string) => {
    setBusy(true); setError('');
    try {
      await api('/api/settings', { method: 'PUT', body: JSON.stringify({ orgLogo }) });
      await reloadOrg();
      toast.success(done);
    } catch (e) {
      setError(fieldErrorOf(e).text);
    } finally {
      setBusy(false);
    }
  };

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      await save(await readLogoFile(file), tr('Logo aggiornato.'));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const remove = async () => {
    if (!(await confirm({ title: tr('Togliere il logo?'), message: tr('Torna l\'icona di Wattly, per tutti gli utenti.'), confirmLabel: tr('Togli il logo'), danger: true }))) return;
    await save('', tr('Logo tolto.'));
  };

  return (
    <section className={cardClass}>
      <CardHeader level={3} title={tr('Logo dell\'organizzazione')} info={tr('Compare nel menu laterale e nella pagina di accesso, per tutti gli utenti. Nome e sottotitolo si cambiano qui sopra.')} />
      <div className="p-4 flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-3 rounded-md border border-line px-4 py-3">
          <OrgLogo size="lg" />
          <div className="min-w-0">
            <div className="font-semibold text-sm truncate">{org.orgName}</div>
            {org.orgSubtitle && <div className="text-xs text-muted truncate">{org.orgSubtitle}</div>}
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <input ref={input} type="file" accept={LOGO_TYPES} className="sr-only" onChange={pick} aria-label={tr('Scegli il file del logo')} tabIndex={-1} />
            <Button variant="primary" loading={busy} onClick={() => input.current?.click()} icon={<ImageUp className="w-3.5 h-3.5" />}>
              {org.logoUrl ? tr('Cambia logo') : tr('Carica logo')}
            </Button>
            {org.logoUrl && <Button variant="dangerOutline" disabled={busy} onClick={remove} icon={<Trash2 className="w-3.5 h-3.5" />}>{tr('Togli il logo')}</Button>}
          </div>
          <p className="text-xs text-muted">{tr('PNG, JPEG, WebP o SVG fino a 512 KB; meglio quadrato e su fondo trasparente.')}</p>
          {error && <p role="alert" className="text-xs font-medium text-rose-700">{error}</p>}
        </div>
      </div>
    </section>
  );
}
