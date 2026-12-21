import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { api, fieldErrorOf, type FieldError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { Button, Field, Input, Select, useFormSnapshot, useToast, CardHeader, InfoTip, cardClass } from '../../components/ui';
import { tr } from '../../i18n';

interface Settings {
  orgName: string;
  orgSubtitle: string;
  agencyName: string;
  autoSyncEnabled: boolean;
  autoSyncHour: number;
  expiryWarningDays: number;
}

interface PortalAdmin {
  id: number;
  name: string;
  baseUrl: string;
  adapter: string;
  active: boolean;
  config: { loginPath?: string; contractPages?: string[]; plansPage?: string; documentsPage?: string; documentSections?: string[] };
  accounts: number;
}


function PortalEditor({ p, onSaved }: { p: PortalAdmin | null; onSaved: () => void }) {
  const [f, setF] = useState({
    name: p?.name || '',
    baseUrl: p?.baseUrl || 'https://',
    active: p?.active ?? true,
    contractPages: (p?.config.contractPages || ['/report-contratti-agenti', '/archivio-contratti']).join(', '),
    plansPage: p?.config.plansPage || '/piani-provvigionali',
    documentsPage: p?.config.documentsPage || '/modulistica',
    documentSections: (p?.config.documentSections || ['energia']).join(', ')
  });
  const [msg, setMsg] = useState('');
  const toast = useToast();
  const [err, setErr] = useState<FieldError | null>(null);
  const { markSaved } = useFormSnapshot(`portal-admin-${p?.id ?? 'new'}`, f);
  const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(''); setErr(null);
    const body = {
      name: f.name, baseUrl: f.baseUrl, adapter: 'filament-report', active: f.active,
      config: { loginPath: '/login', contractPages: list(f.contractPages), plansPage: f.plansPage, documentsPage: f.documentsPage, documentSections: list(f.documentSections) }
    };
    try {
      await api(p ? `/api/portal/admin/portals/${p.id}` : '/api/portal/admin/portals', { method: p ? 'PUT' : 'POST', body: JSON.stringify(body) });
      markSaved();
      toast.success(tr('Portale salvato.'));
      onSaved();
    } catch (e2) { setErr(fieldErrorOf(e2)); }
  };

  return (
    <form onSubmit={save} className="border border-line rounded-xl p-4 space-y-3 bg-white">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label={tr('Nome mandante / portale')} error={err?.field === 'name' && err.text}><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })}  /></Field>
        <Field label={tr('Indirizzo del portale')} error={err?.field === 'baseUrl' && err.text}><Input required value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })}  /></Field>
      </div>
      <details open className="text-xs">
        <summary className="cursor-pointer font-bold text-slate-600">{tr('Percorsi avanzati del portale')}</summary>
        <div className="grid sm:grid-cols-2 gap-3 mt-2">
          <Field label={tr('Pagine report pratiche (separate da virgola)')}><Input value={f.contractPages} onChange={(e) => setF({ ...f, contractPages: e.target.value })}  /></Field>
          <Field label={tr('Pagina piani provvigionali')}><Input value={f.plansPage} onChange={(e) => setF({ ...f, plansPage: e.target.value })}  /></Field>
          <Field label={tr('Pagina modulistica')}><Input value={f.documentsPage} onChange={(e) => setF({ ...f, documentsPage: e.target.value })}  /></Field>
          <Field label={tr('Sezioni modulistica da scaricare')}><Input value={f.documentSections} onChange={(e) => setF({ ...f, documentSections: e.target.value })}  /></Field>
        </div>
      </details>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> {tr('Attivo')}</label>
      {err && !['name', 'baseUrl'].includes(err.field) && <div role="alert" className="text-xs text-rose-700 font-semibold">{err.text}</div>}
      {msg && <div className="text-xs text-emerald-700 font-semibold">{msg}</div>}
      <Button type="submit" variant="primary" size="sm"><Save className="w-3.5 h-3.5" /> {tr('Salva')}</Button>
    </form>
  );
}

export function OrgSettingsPage() {
  const { refresh } = useAuth();
  const { reload } = usePortal();
  const [s, setS] = useState<Settings | null>(null);
  const [portals, setPortals] = useState<PortalAdmin[]>([]);
  const [msg, setMsg] = useState('');
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const { markSaved } = useFormSnapshot('org-settings', s);
  const [err, setErr] = useState<FieldError | null>(null);
  const errOf = (k: string) => err?.field === k && err.text;

  const loadPortals = () => api<{ portals: PortalAdmin[] }>('/api/portal/admin/portals').then((r) => setPortals(r.portals));
  useEffect(() => {
    api<{ settings: Settings }>('/api/settings').then((r) => { setS(r.settings); markSaved(r.settings); });
    loadPortals();
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!s) return;
    setErr(null);
    try {
      const r = await api<{ settings: Settings }>('/api/settings', { method: 'PUT', body: JSON.stringify(s) });
      setS(r.settings);
      markSaved(r.settings);
      toast.success(tr('Impostazioni salvate.'));
      refresh();
    } catch (e2) {
      const fe = fieldErrorOf(e2);
      if (fe.field) setErr(fe); else toast.error(fe.text);
    }
  };

  if (!s) return <div className="text-xs text-muted">{tr('Caricamento…')}</div>;
  return (
    <div className="space-y-6 max-w-3xl">
      <form onSubmit={save} className={cardClass}>
        <CardHeader title={tr('Organizzazione')} />
        <div className="p-4 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label={tr('Nome agenzia / team')} error={errOf('orgName')}><Input value={s.orgName} onChange={(e) => setS({ ...s, orgName: e.target.value })}  /></Field>
            <Field label={tr('Sottotitolo')} error={errOf('orgSubtitle')}><Input value={s.orgSubtitle} onChange={(e) => setS({ ...s, orgSubtitle: e.target.value })}  /></Field>
            <Field className="sm:col-span-2" label={tr('Ragione sociale mandataria')} error={errOf('agencyName')} info={tr('Compare come «Nome agenzia» sulle PDA. Lasciare vuoto se non richiesto.')}><Input value={s.agencyName} onChange={(e) => setS({ ...s, agencyName: e.target.value.toUpperCase() })}  />
            </Field>
            <Field label={tr('Avviso scadenze forniture (giorni prima)')} error={errOf('expiryWarningDays')}><Input type="number" min={15} max={365} value={s.expiryWarningDays} onChange={(e) => setS({ ...s, expiryWarningDays: Number(e.target.value) })}  />
            </Field>
            <Field label={tr('Aggiornamento automatico dai portali (ora)')}><Select value={s.autoSyncHour} onChange={(e) => setS({ ...s, autoSyncHour: Number(e.target.value) })} >
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
              </Select>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={s.autoSyncEnabled} onChange={(e) => setS({ ...s, autoSyncEnabled: e.target.checked })} /> {tr('Aggiorna ogni giorno gli agenti con password salvata (a server acceso)')}</label>
          {msg && <div className="text-xs text-emerald-700 font-semibold">{msg}</div>}
          <Button type="submit" variant="primary" size="sm"><Save className="w-3.5 h-3.5" /> {tr('Salva')}</Button>
        </div>
      </form>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1">
            <h2 className="text-sm font-extrabold text-slate-900">{tr('Portali dei mandanti')}</h2>
            <InfoTip about={tr('Portali dei mandanti')}>{tr('L\'aggiornamento automatico richiede un modulo privato per quel portale. Senza, le pratiche si importano da file.')}</InfoTip>
          </div>
          <button onClick={() => setAdding(!adding)} className="text-xs font-bold text-sky-700 underline cursor-pointer">{adding ? tr('Annulla') : tr('Aggiungi portale')}</button>
        </div>
        {adding && <PortalEditor p={null} onSaved={() => { setAdding(false); loadPortals(); reload(); }} />}
        {portals.map((p) => (
          <div key={p.id} className="space-y-1">
            <div className="text-xs text-muted">{tr('{{accounts}} agenti collegati', { accounts: p.accounts })}</div>
            <PortalEditor p={p} onSaved={() => { loadPortals(); reload(); }} />
          </div>
        ))}
      </div>
    </div>
  );
}
