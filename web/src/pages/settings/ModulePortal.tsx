import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Pencil } from 'lucide-react';
import { isWebAddress } from '@shared/validators';
import { api, can, fieldErrorOf, type FieldError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { Button, buttonClass, Checkbox, Field, IconButton, Input, Notice, Select, SidePanel, useFormSnapshot, usePanelClose, useToast } from '../../components/ui';
import type { Agency } from '../mandates/data';
import { tr } from '../../i18n';

interface PortalAdmin {
  id: number;
  name: string;
  baseUrl: string;
  /** Modulo che lo legge */
  moduleId: string | null;
  active: boolean;
  config: { loginPath?: string; contractPages?: string[]; plansPage?: string; documentsPage?: string; documentSections?: string[] };
  schedule: { enabled: boolean; hour: number };
  accounts: number;
}
interface PortalData { portals: PortalAdmin[]; agencies: Agency[] }

/** Portali e agenzie, letti una volta per tutte le schede dei moduli. */
export function useModulePortals() {
  const [data, setData] = useState<PortalData | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    Promise.all([api<{ portals: PortalAdmin[] }>('/api/portal/admin/portals'), api<{ agencies: Agency[] }>('/api/mandates/agencies')])
      .then(([p, a]) => { setData({ portals: p.portals, agencies: a.agencies }); setError(''); })
      .catch((e) => setError((e as Error).message));
  }, []);
  useEffect(load, [load]);
  return { data, error, load };
}

/** Pagine che il modulo legge, solo se diverse dalle sue; gli elenchi si scrivono separati da virgola. */
const PAGES = { contractPages: true, plansPage: false, documentsPage: false, documentSections: true } as const;
type PageKey = keyof typeof PAGES;
const pageText = (v?: string | string[]) => (Array.isArray(v) ? v.join(', ') : v || '');
const siteOf = (url: string) => { try { return new URL(url).origin; } catch { return ''; } };

/** Impostazioni di un portale: indirizzo, orario, agenzie che lo usano e percorsi. */
function PortalPanel({ p, agencies, onClose, onSaved }: { p: PortalAdmin; agencies: Agency[]; onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth();
  const canMatch = can(user, 'mandates.manage');
  const toast = useToast();
  const [f, setF] = useState({
    name: p.name,
    baseUrl: p.baseUrl || 'https://',
    active: p.active,
    auto: p.schedule.enabled,
    hour: p.schedule.hour,
    contractPages: pageText(p.config.contractPages),
    plansPage: pageText(p.config.plansPage),
    documentsPage: pageText(p.config.documentsPage),
    documentSections: pageText(p.config.documentSections),
    // Un elenco salvato vuoto vuol dire tutte le sezioni; se manca vale quella del modulo
    allSections: p.config.documentSections?.length === 0
  });
  const [used, setUsed] = useState<number[]>(() => agencies.filter((a) => a.portalId === p.id).map((a) => a.id));
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const { dirty, markSaved } = useFormSnapshot(`portal-admin-${p.id}`, { f, used: [...used].sort((a, b) => a - b) });
  const close = usePanelClose(dirty, onClose);
  const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const errOf = (k: string) => err?.field === k && err.text;
  /** Una voce vuota non si manda, così vale quella del modulo; una non toccata resta com'è salvata. */
  const pagesToSave = () => {
    const config = { ...p.config };
    for (const k of Object.keys(PAGES) as PageKey[]) {
      if (f[k] === pageText(p.config[k])) continue;
      delete config[k];
      const value = PAGES[k] ? list(f[k]) : f[k].trim();
      if (value.length) Object.assign(config, { [k]: value });
    }
    if (f.allSections) config.documentSections = [];
    else if (!config.documentSections?.length) delete config.documentSections;
    return config;
  };
  const newSite = p.accounts > 0 && Boolean(siteOf(f.baseUrl)) && siteOf(f.baseUrl) !== siteOf(p.baseUrl);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      const r = await api<{ passwordsRemoved?: number }>(`/api/portal/admin/portals/${p.id}`, {
        method: 'PUT', body: JSON.stringify({ name: f.name, baseUrl: f.baseUrl, active: f.active, config: pagesToSave(), schedule: { enabled: f.auto, hour: f.hour } })
      });
      if (canMatch) {
        for (const a of agencies) {
          const want = used.includes(a.id);
          if (want !== (a.portalId === p.id)) await api(`/api/mandates/agencies/${a.id}`, { method: 'PUT', body: JSON.stringify({ portalId: want ? p.id : null }) });
        }
      }
      markSaved();
      toast.success(r.passwordsRemoved ? tr('Portale salvato. Password cancellate: {{n}}. Gli agenti le riscrivono in Accessi ai portali.', { n: r.passwordsRemoved }) : tr('Portale salvato.'));
      onSaved();
      onClose();
    } catch (e2) { setErr(fieldErrorOf(e2)); } finally { setBusy(false); }
  };

  return (
    <SidePanel
      open
      width="max-w-lg"
      title={tr('Modifica portale')}
      subtitle={p.name}
      onClose={close}
      footer={
        <>
          <Button onClick={close} disabled={busy}>{tr('Annulla')}</Button>
          <Button type="submit" form="portal-form" loading={busy} variant="primary">{tr('Salva portale')}</Button>
        </>
      }
    >
      <form id="portal-form" onSubmit={save} className="space-y-4 text-xs">
        <Field label={tr('Nome del portale')} error={errOf('name')}><Input required placeholder={tr('Es. CRM Agenzia')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={tr('Indirizzo del portale')} error={errOf('baseUrl')}><Input required placeholder={tr('Es. https://crm.example.com')} value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} /></Field>
        {newSite && <Notice tone="warning">{tr('Con un altro sito le password salvate dagli agenti si cancellano: ognuno riscrive la sua in Accessi ai portali.')}</Notice>}
        <fieldset className="space-y-2">
          <legend className="font-semibold text-slate-600 mb-1">{tr('Aggiornamento automatico')}</legend>
          <div className="flex flex-wrap items-center gap-3">
            <Checkbox checked={f.auto} onChange={(e) => setF({ ...f, auto: e.target.checked })}>{tr('Una volta al giorno')}</Checkbox>
            <label className="flex items-center gap-2">{tr('dalle ore')}
              <Select disabled={!f.auto} value={f.hour} onChange={(e) => setF({ ...f, hour: Number(e.target.value) })} className="w-auto">
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
              </Select>
            </label>
          </div>
          <p className="text-muted">{tr('Vale per gli agenti che hanno salvato la password. Se a quell\'ora il server è spento, l\'aggiornamento parte appena si riaccende.')}</p>
        </fieldset>
        {canMatch && (
          <div>
            <div className="font-semibold text-slate-600 mb-1">{tr('Agenzie che lo usano')}</div>
            {agencies.length === 0 ? <p className="text-muted">{tr('Nessuna agenzia inserita.')}</p> : (
              <div className="flex flex-wrap gap-1.5">
                {agencies.map((a) => (
                  <label key={a.id} className={`px-2 py-1 rounded-md border cursor-pointer ${used.includes(a.id) ? 'bg-sky-50 border-sky-400 text-brand-strong font-medium' : 'border-field'}`}>
                    <input type="checkbox" className="mr-1" checked={used.includes(a.id)} onChange={() => setUsed((u) => (u.includes(a.id) ? u.filter((x) => x !== a.id) : [...u, a.id]))} />
                    {a.name}{a.portalName && a.portalId !== p.id ? tr(' (ora: {{name}})', { name: a.portalName }) : ''}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        <details>
          <summary className="cursor-pointer font-semibold text-slate-600">{tr('Percorsi avanzati del portale')}</summary>
          <div className="space-y-3 mt-2">
            <p className="text-muted">{tr('Facoltativi: con un campo vuoto vale quello previsto dal modulo di collegamento.')}</p>
            <Field label={tr('Pagine report pratiche (separate da virgola)')}><Input value={f.contractPages} onChange={(e) => setF({ ...f, contractPages: e.target.value })} /></Field>
            <Field label={tr('Pagina piani provvigionali')}><Input value={f.plansPage} onChange={(e) => setF({ ...f, plansPage: e.target.value })} /></Field>
            <Field label={tr('Pagina modulistica')}><Input value={f.documentsPage} onChange={(e) => setF({ ...f, documentsPage: e.target.value })} /></Field>
            <Field label={tr('Sezioni modulistica da scaricare')}><Input disabled={f.allSections} value={f.allSections ? '' : f.documentSections} onChange={(e) => setF({ ...f, documentSections: e.target.value })} /></Field>
            <Checkbox checked={f.allSections} onChange={(e) => setF({ ...f, allSections: e.target.checked })}>{tr('Tutte le sezioni della modulistica')}</Checkbox>
          </div>
        </details>
        <Checkbox checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} className="font-semibold text-slate-600">{tr('Attivo')}</Checkbox>
        {err && !['name', 'baseUrl'].includes(err.field) && <div role="alert" className="text-rose-700 font-medium">{err.text}</div>}
      </form>
    </SidePanel>
  );
}

/** Nella scheda di un modulo in funzione: i portali che legge, con le loro impostazioni. Di solito uno; tutti quelli del suo tipo, se ce n'erano già. */
export function ModulePortals({ moduleId, data, onSaved }: { moduleId: string; data: PortalData; onSaved: () => void }) {
  const { reload } = usePortal();
  const [edit, setEdit] = useState<PortalAdmin | null>(null);
  const portals = data.portals.filter((p) => p.moduleId === moduleId);
  if (!portals.length) return null;
  return (
    <div className="basis-full rounded-md border border-line bg-head">
      <ul className="divide-y divide-line" aria-label={tr('Portali di questo modulo')}>
        {portals.map((p) => {
          const hasAddress = isWebAddress(p.baseUrl);
          const users = data.agencies.filter((a) => a.portalId === p.id);
          return (
            <li key={p.id} data-portal={p.id} className="p-3 flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1 basis-56 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900 wrap-anywhere">{p.name}</span>
                  {!p.active && <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 font-semibold">{tr('non attivo')}</span>}
                </div>
                {hasAddress ? <div className="text-muted wrap-anywhere">{p.baseUrl}</div>
                  : <div><span className="inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">{tr('Indirizzo da inserire')}</span></div>}
                <div className={users.length || !p.active ? 'text-slate-700' : 'text-amber-800 font-medium'}>
                  {users.length ? tr('Agenzie: {{names}}', { names: users.map((a) => a.name).join(', ') }) : tr('Non ancora abbinato a un\'agenzia: apri Modifica e scegli chi lo usa.')}
                  {` · ${p.accounts === 1 ? tr('1 agente collegato') : tr('{{accounts}} agenti collegati', { accounts: p.accounts })}`}
                </div>
                <div className="text-slate-700">{p.schedule.enabled ? tr('Si aggiorna ogni giorno dalle {{hour}}:00', { hour: String(p.schedule.hour).padStart(2, '0') }) : tr('Aggiornamento automatico spento: solo con il pulsante')}</div>
              </div>
              {hasAddress && <a href={p.baseUrl} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'sm')}><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Apri')}</a>}
              <IconButton onClick={() => setEdit(p)} title={tr('Modifica')} label={tr('Modifica {{label}}', { label: p.name })} outlined><Pencil className="w-4 h-4" /></IconButton>
            </li>
          );
        })}
      </ul>
      {edit && <PortalPanel key={edit.id} p={edit} agencies={data.agencies} onClose={() => setEdit(null)} onSaved={() => { onSaved(); void reload(); }} />}
    </div>
  );
}
