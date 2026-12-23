import React, { useRef, useState } from 'react';
import { ImageUp, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import { LOGO_TYPES, readLogoFile } from '../lib/logo-file';
import { useConfirm } from './ConfirmDialog';
import { reloadSupplierLogos, SupplierLogo, useSupplierLogo } from './SupplierLogo';
import { Button, useToast } from './ui';
import { tr } from '../i18n';

/** Logo del fornitore in Regole mandanti: carica, cambia, togli. */
export function SupplierLogoEditor({ slug, name }: { slug: string; name: string }) {
  const logo = useSupplierLogo({ slug });
  const toast = useToast();
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/suppliers/logo/${encodeURIComponent(slug)}`;

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      await reloadSupplierLogos();
      toast.success(done);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void run(async () => api(url, { method: 'PUT', body: JSON.stringify({ image: await readLogoFile(file) }) }), tr('Logo aggiornato.'));
  };
  const remove = async () => {
    const message = logo?.origin === 'PORTALE'
      ? tr('Al suo posto restano le iniziali: il portale non lo scaricherà di nuovo.')
      : tr('Al suo posto restano le iniziali, o il logo del portale al prossimo aggiornamento.');
    if (await confirm({ title: tr('Togliere il logo?'), message, confirmLabel: tr('Togli il logo'), danger: true })) await run(() => api(url, { method: 'DELETE' }), tr('Logo tolto.'));
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <SupplierLogo slug={slug} name={name} size="lg" />
      <input ref={input} type="file" accept={LOGO_TYPES} className="sr-only" onChange={pick} aria-label={tr('Scegli il file del logo')} tabIndex={-1} />
      <Button size="xs" loading={busy} onClick={() => input.current?.click()} icon={<ImageUp className="w-3.5 h-3.5" />}>{logo ? tr('Cambia logo') : tr('Carica logo')}</Button>
      {logo && <Button size="xs" variant="dangerOutline" disabled={busy} onClick={() => void remove()} icon={<Trash2 className="w-3.5 h-3.5" />}>{tr('Togli il logo')}</Button>}
      <span className="text-muted">{logo?.origin === 'PORTALE' ? tr('Preso dal portale.') : tr('PNG, JPEG, WebP o SVG fino a 512 KB.')}</span>
    </div>
  );
}
