import React, { useRef, useState } from 'react';
import { Globe, ImageUp, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { LOGO_TYPES, readLogoFile } from '../../lib/logo-file';
import { useConfirm } from '../ui/ConfirmDialog';
import { reloadSupplierLogos, SupplierLogo, useOtherSuppliers, useSupplierLogo } from './SupplierLogo';
import { Button, Field, Input, Notice, SidePanel, useToast } from '../ui';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

/** Logo del fornitore in Fornitori e regole: dal sito del fornitore, caricato a mano, tolto. Quello automatico viene prima. */
export function SupplierLogoEditor({ slug, name }: { slug: string; name: string }) {
  const logo = useSupplierLogo({ slug });
  const { hasPortals } = usePortal();
  const toast = useToast();
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [siteOpen, setSiteOpen] = useState(false);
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
  const automatic = Boolean(logo) && logo?.origin !== 'MANUALE';
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void run(async () => api(url, { method: 'PUT', body: JSON.stringify({ image: await readLogoFile(file) }) }), automatic ? tr('Logo caricato: si vedrà togliendo quello automatico.') : tr('Logo aggiornato.'));
  };
  const remove = async () => {
    const message = logo?.origin !== 'MANUALE' && logo?.hasOwn
      ? tr('Al suo posto compare quello caricato a mano.')
      : !hasPortals ? tr('Al suo posto restano le iniziali.')
      : logo?.origin === 'PORTALE'
        ? tr('Al suo posto restano le iniziali: il portale non lo scaricherà di nuovo.')
        : tr('Al suo posto restano le iniziali, o il logo del portale al prossimo aggiornamento.');
    if (await confirm({ title: tr('Togliere il logo?'), message, confirmLabel: tr('Togli il logo'), danger: true })) await run(() => api(url, { method: 'DELETE' }), tr('Logo tolto.'));
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <SupplierLogo slug={slug} name={name} size="lg" />
      <input ref={input} type="file" accept={LOGO_TYPES} className="sr-only" onChange={pick} aria-label={tr('Scegli il file del logo')} tabIndex={-1} />
      <Button size="xs" loading={busy} onClick={() => input.current?.click()} icon={<ImageUp className="w-3.5 h-3.5" />}>{logo && !automatic ? tr('Cambia logo') : tr('Carica logo')}</Button>
      <Button size="xs" disabled={busy} onClick={() => setSiteOpen(true)} icon={<Globe className="w-3.5 h-3.5" />}>{tr('Prendi dal sito')}</Button>
      {logo && <Button size="xs" variant="dangerOutline" disabled={busy} onClick={() => void remove()} icon={<Trash2 className="w-3.5 h-3.5" />}>{tr('Togli il logo')}</Button>}
      <span className="text-muted">
        {logo?.origin === 'PORTALE' ? (hasPortals ? tr('Preso dal portale.') : tr('Preso in automatico.')) : logo?.origin === 'SITO' ? tr('Preso dal sito del fornitore.') : tr('PNG, JPEG, WebP o SVG fino a 512 KB.')}
        {automatic && logo?.hasOwn && ` ${tr('Per usare quello caricato a mano, togli questo.')}`}
      </span>
      {siteOpen && <SiteLogoPanel name={name} source={logo?.source ?? ''} onClose={() => setSiteOpen(false)} onPick={(image, site) => { setSiteOpen(false); void run(() => api(url, { method: 'PUT', body: JSON.stringify({ image, site }) }), logo?.origin === 'PORTALE' ? (hasPortals ? tr('Logo salvato: si vede quello del portale finché non lo togli.') : tr('Logo caricato: si vedrà togliendo quello automatico.')) : tr('Logo aggiornato.')); }} />}
    </div>
  );
}

/** Cerca le immagini nella pagina iniziale del sito del fornitore; quale usare lo decide l'utente. */
function SiteLogoPanel({ name, source, onClose, onPick }: { name: string; source: string; onClose: () => void; onPick: (image: string, site: string) => void }) {
  const [site, setSite] = useState(source);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [found, setFound] = useState<{ site: string; choices: Array<{ url: string; image: string }> } | null>(null);
  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(''); setFound(null);
    try { setFound(await api('/api/suppliers/logo-from-site', { method: 'POST', body: JSON.stringify({ site }) })); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <SidePanel open title={tr('Logo dal sito del fornitore')} subtitle={name} onClose={onClose}>
      <form onSubmit={search} className="space-y-3 text-xs">
        <Field label={tr('Sito ufficiale')} error={error}><Input value={site} placeholder={tr('Es. www.esempio.it')} onChange={(e) => setSite(e.target.value)} /></Field>
        <Button type="submit" variant="primary" size="sm" loading={busy} disabled={!site.trim()}>{tr('Cerca i loghi')}</Button>
        <p className="text-muted">{tr('Il logo resta nei dati di questa installazione e appartiene al fornitore: usalo solo per riconoscerlo.')}</p>
      </form>
      {found && (found.choices.length === 0
        ? <Notice tone="warning" className="mt-4">{tr('Nessun logo utilizzabile in questa pagina: scaricalo dal sito e caricalo a mano.')}</Notice>
        : (
          <ul className="mt-4 grid grid-cols-2 gap-2">
            {found.choices.map((c, i) => (
              <li key={c.url}>
                <button type="button" onClick={() => onPick(c.image, found.site)} aria-label={tr('Usa il logo {{n}}', { n: i + 1 })} title={c.url} className="w-full h-24 p-2 rounded-md border border-line bg-(--logo-paper) hover:border-brand cursor-pointer focus-ring">
                  <img src={c.image} alt="" className="w-full h-full object-contain keep-colors" />
                </button>
              </li>
            ))}
          </ul>
        ))}
    </SidePanel>
  );
}

/** Loghi dei fornitori che compaiono solo in pratiche o documenti, senza scheda propria. */
export function OtherSupplierLogos() {
  const others = useOtherSuppliers();
  const [open, setOpen] = useState(false);
  if (others.length === 0) return null;
  return (
    <>
      <Button size="xs" onClick={() => setOpen(true)}>{tr('Loghi di altri fornitori ({{n}})', { n: others.length })}</Button>
      <SidePanel open={open} width="max-w-xl" title={tr('Loghi di altri fornitori')} subtitle={tr('Presenti nelle pratiche o nei documenti, senza una scheda in Fornitori e regole.')} onClose={() => setOpen(false)}>
        <ul className="divide-y divide-line text-xs">
          {others.map((o) => <li key={o.slug} className="py-3 space-y-2"><div className="font-semibold">{o.name}</div><SupplierLogoEditor slug={o.slug} name={o.name} /></li>)}
        </ul>
      </SidePanel>
    </>
  );
}
