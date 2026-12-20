import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { useFormSnapshot, useToast } from '../../components/ui';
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

const input = 'w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-sky-500 outline-none';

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
  const [err, setErr] = useState('');
  const { markSaved } = useFormSnapshot(`portal-admin-${p?.id ?? 'new'}`, f);
  const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(''); setErr('');
    const body = {
      name: f.name, baseUrl: f.baseUrl, adapter: 'filament-report', active: f.active,
      config: { loginPath: '/login', contractPages: list(f.contractPages), plansPage: f.plansPage, documentsPage: f.documentsPage, documentSections: list(f.documentSections) }
    };
    try {
      await api(p ? `/api/portal/admin/portals/${p.id}` : '/api/portal/admin/portals', { method: p ? 'PUT' : 'POST', body: JSON.stringify(body) });
      markSaved();
      toast.success(tr('Portale salvato.'));
      onSaved();
    } catch (e2) { setErr((e2 as Error).message); }
  };

  return (
    <form onSubmit={save} className="border border-slate-200 rounded-xl p-4 space-y-3 bg-white">
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-xs font-bold text-slate-700">{tr('Nome mandante / portale')}<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={`${input} mt-1`} /></label>
        <label className="text-xs font-bold text-slate-700">{tr('Indirizzo del portale')}<input required value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} className={`${input} mt-1`} /></label>
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer font-bold text-slate-600">{tr('Percorsi avanzati del portale')}</summary>
        <div className="grid sm:grid-cols-2 gap-3 mt-2">
          <label className="font-semibold text-slate-600">{tr('Pagine report pratiche (separate da virgola)')}<input value={f.contractPages} onChange={(e) => setF({ ...f, contractPages: e.target.value })} className={`${input} mt-1`} /></label>
          <label className="font-semibold text-slate-600">{tr('Pagina piani provvigionali')}<input value={f.plansPage} onChange={(e) => setF({ ...f, plansPage: e.target.value })} className={`${input} mt-1`} /></label>
          <label className="font-semibold text-slate-600">{tr('Pagina modulistica')}<input value={f.documentsPage} onChange={(e) => setF({ ...f, documentsPage: e.target.value })} className={`${input} mt-1`} /></label>
          <label className="font-semibold text-slate-600">{tr('Sezioni modulistica da scaricare')}<input value={f.documentSections} onChange={(e) => setF({ ...f, documentSections: e.target.value })} className={`${input} mt-1`} /></label>
        </div>
      </details>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> {tr('Attivo')}</label>
      {err && <div className="text-xs text-red-700 font-semibold">{err}</div>}
      {msg && <div className="text-xs text-emerald-700 font-semibold">{msg}</div>}
      <button className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-800 text-white text-xs font-bold cursor-pointer"><Save className="w-3.5 h-3.5" /> {tr('Salva')}</button>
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

  const loadPortals = () => api<{ portals: PortalAdmin[] }>('/api/portal/admin/portals').then((r) => setPortals(r.portals));
  useEffect(() => {
    api<{ settings: Settings }>('/api/settings').then((r) => { setS(r.settings); markSaved(r.settings); });
    loadPortals();
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!s) return;
    try {
      const r = await api<{ settings: Settings }>('/api/settings', { method: 'PUT', body: JSON.stringify(s) });
      setS(r.settings);
      markSaved(r.settings);
      toast.success(tr('Impostazioni salvate.'));
      refresh();
    } catch (e2) { toast.error((e2 as Error).message); }
  };

  if (!s) return <div className="text-xs text-slate-500">{tr('Caricamento…')}</div>;
  return (
    <div className="space-y-6 max-w-3xl">
      <form onSubmit={save} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h2 className="text-sm font-extrabold text-slate-900">{tr('Organizzazione')}</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="text-xs font-bold text-slate-700">{tr('Nome agenzia / team')}<input value={s.orgName} onChange={(e) => setS({ ...s, orgName: e.target.value })} className={`${input} mt-1`} /></label>
          <label className="text-xs font-bold text-slate-700">{tr('Sottotitolo')}<input value={s.orgSubtitle} onChange={(e) => setS({ ...s, orgSubtitle: e.target.value })} className={`${input} mt-1`} /></label>
          <label className="text-xs font-bold text-slate-700 sm:col-span-2">{tr('Ragione sociale mandataria (campo "Nome agenzia" sulle PDA)')}
            <input value={s.agencyName} onChange={(e) => setS({ ...s, agencyName: e.target.value.toUpperCase() })} placeholder={tr('Lasciare vuoto se non richiesto')} className={`${input} mt-1`} />
          </label>
          <label className="text-xs font-bold text-slate-700">{tr('Avviso scadenze forniture (giorni prima)')}
            <input type="number" min={15} max={365} value={s.expiryWarningDays} onChange={(e) => setS({ ...s, expiryWarningDays: Number(e.target.value) })} className={`${input} mt-1`} />
          </label>
          <label className="text-xs font-bold text-slate-700">{tr('Aggiornamento automatico dai portali (ora)')}
            <select value={s.autoSyncHour} onChange={(e) => setS({ ...s, autoSyncHour: Number(e.target.value) })} className={`${input} mt-1`}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={s.autoSyncEnabled} onChange={(e) => setS({ ...s, autoSyncEnabled: e.target.checked })} /> {tr('Aggiorna automaticamente ogni giorno gli agenti con password salvata (il server deve essere acceso)')}</label>
        {msg && <div className="text-xs text-emerald-700 font-semibold">{msg}</div>}
        <button className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-800 text-white text-xs font-bold cursor-pointer"><Save className="w-3.5 h-3.5" /> {tr('Salva')}</button>
      </form>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-extrabold text-slate-900">{tr('Portali dei mandanti')}</h2>
          <button onClick={() => setAdding(!adding)} className="text-xs font-bold text-sky-700 underline cursor-pointer">{adding ? tr('Annulla') : tr('Aggiungi portale')}</button>
        </div>
        <p className="text-xs text-slate-500">{tr('La sincronizzazione automatica richiede un connettore del portale installato come modulo privato; senza connettore le pratiche si importano da file.')}</p>
        {adding && <PortalEditor p={null} onSaved={() => { setAdding(false); loadPortals(); reload(); }} />}
        {portals.map((p) => (
          <div key={p.id} className="space-y-1">
            <div className="text-xs text-slate-500">{tr('{{accounts}} agenti collegati', { accounts: p.accounts })}</div>
            <PortalEditor p={p} onSaved={() => { loadPortals(); reload(); }} />
          </div>
        ))}
      </div>
    </div>
  );
}
