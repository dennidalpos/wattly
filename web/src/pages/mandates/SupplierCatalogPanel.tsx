import { useCallback, useEffect, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { api, can } from '../../api/client';
import { useJobRunner } from '../../api/jobs';
import { SourceLink } from '../../components/records/SourceLink';
import { Button, EmptyState, SearchInput, SidePanel, useToast } from '../../components/ui';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';
import { tr } from '../../i18n';
import { fmtDate } from '../../lib/format';

interface Seller { vat: string; name: string; address: string | null; site: string | null; contacts: string | null; power: boolean; gas: boolean; supplier: { id: number; slug: string; name: string; sure: boolean } | null }
interface Catalog { files: Array<{ commodity: 'POWER' | 'GAS'; file: string; date: string | null; loadedAt: string; rows: number }>; results: Seller[]; total: number }

/** Elenco ufficiale dei venditori di luce e gas: si cerca il fornitore e lo si aggiunge ai propri. Si scarica solo premendo il pulsante. */
export function SupplierCatalogPanel({ onClose, onChanged }: { onClose: () => void; /** Fornitore aggiunto o completato. */ onChanged: () => void }) {
  const { user } = useAuth();
  const canManage = can(user, 'suppliers.manage');
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const [data, setData] = useState<Catalog | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async (text: string, alive: () => boolean = () => true) => {
    try {
      const found = await api<Catalog>(`/api/supplier-catalog?q=${encodeURIComponent(text)}`);
      if (alive()) { setData(found); setError(''); }
    } catch (e) { if (alive()) setError((e as Error).message); }
  }, []);
  useEffect(() => {
    let on = true;
    const t = setTimeout(() => void load(q, () => on), 200);
    return () => { on = false; clearTimeout(t); };
  }, [q, load]);

  const jobs = useJobRunner();
  const run = async (what: string, work: () => Promise<string>) => {
    setBusy(what);
    try { toast.success(await work()); } catch (e) { toast.error((e as Error).message); } finally { setBusy(''); }
  };
  const download = () => run('download', async () => {
    await jobs.run('/api/supplier-catalog/download', { method: 'POST' });
    await load(q);
    return tr('Elenco aggiornato.');
  });
  const upload = (list: FileList | null) => {
    if (!list?.length) return;
    const fd = new FormData();
    Array.from(list).forEach((f) => fd.append('files', f));
    void run('upload', async () => {
      await api('/api/supplier-catalog/upload', { method: 'POST', body: fd });
      await load(q);
      return tr('Elenco aggiornato.');
    });
  };
  const add = (s: Seller) => run(s.vat, async () => {
    await api('/api/suppliers', { method: 'POST', body: JSON.stringify({ name: s.name, partitaIva: s.vat }) });
    onChanged();
    await load(q);
    return tr('"{{name}}" aggiunto ai fornitori.', { name: s.name });
  });
  /** Stesso nome ma senza partita IVA: lo conferma l'utente. */
  const same = async (s: Seller) => {
    if (!s.supplier || !(await confirm({ title: tr('È lo stesso fornitore?'), message: tr('"{{mine}}" prende la partita IVA {{vat}} di "{{name}}". Il nome e tutto il resto non cambiano.', { mine: s.supplier.name, vat: s.vat, name: s.name }), confirmLabel: tr('È lo stesso') }))) return;
    const { id } = s.supplier;
    void run(s.vat, async () => {
      await api(`/api/suppliers/${id}`, { method: 'PUT', body: JSON.stringify({ partitaIva: s.vat }) });
      onChanged();
      await load(q);
      return tr('Partita IVA salvata.');
    });
  };

  const label = (c: 'POWER' | 'GAS') => (c === 'POWER' ? tr('Luce') : tr('Gas'));
  return (
    <SidePanel open title={tr('Elenco ufficiale dei venditori')} subtitle={tr('Venditori di luce e gas pubblicati da ARERA')} onClose={onClose}>
      <div className="space-y-3 text-xs">
        {data && data.files.length > 0 && (
          <p className="text-slate-700">{data.files.map((f) => tr('{{what}}: {{n}} venditori al {{date}}', { what: label(f.commodity), n: f.rows, date: fmtDate(f.date ?? f.loadedAt) })).join(' · ')} <SourceLink entry="elenco-venditori" /></p>
        )}
        {canManage && (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant={data?.files.length === 0 ? 'primary' : 'secondary'} loading={busy === 'download'} disabled={busy !== ''} onClick={() => void download()}><Download className="w-3.5 h-3.5" /> {data?.files.length ? tr('Aggiorna da ARERA') : tr('Scarica da ARERA')}</Button>
              <label className={`inline-flex items-center gap-1 font-semibold text-brand underline cursor-pointer tap-link focus-within:ring-2 ${busy ? 'pointer-events-none opacity-60' : ''}`}>
                <Upload className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Carica i file a mano')}
                <input type="file" multiple accept=".zip,.xlsx" className="sr-only" disabled={busy !== ''} onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
              </label>
            </div>
            <p className="text-muted">{tr('Wattly si collega ad arera.it solo quando premi il pulsante e non invia nessun tuo dato.')}</p>
          </div>
        )}
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        {data?.files.length === 0 && (
          <EmptyState title={tr('Elenco non ancora scaricato')} description={canManage ? tr('Scaricalo per scegliere i fornitori con nome e partita IVA già scritti.') : tr('Lo scarica chi gestisce i fornitori. Intanto puoi aggiungere un fornitore a mano.')} />
        )}
        {data && data.files.length > 0 && (
          <>
            <SearchInput label={tr('Cerca per nome o partita IVA')} placeholder={tr('Cerca per nome o partita IVA')} value={q} onChange={(e) => setQ(e.target.value)} />
            {data.total === 0 && <EmptyState title={tr('Nessun venditore con questo nome')} description={tr('L\'elenco riporta la ragione sociale, che può essere diversa dal marchio: prova con la partita IVA.')} />}
            <ul className="divide-y divide-line">
              {data.results.map((s) => (
                <li key={s.vat} className="py-2 flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-slate-900 break-words">{s.name}</div>
                    <div className="text-muted break-words">{tr('P.IVA {{vat}}', { vat: s.vat })} · {[s.power && tr('Luce'), s.gas && tr('Gas')].filter(Boolean).join(', ')}{s.address && ` · ${s.address}`}</div>
                    {s.supplier && !s.supplier.sure && <div className="text-amber-800">{tr('Hai già "{{name}}", senza partita IVA.', { name: s.supplier.name })}</div>}
                  </div>
                  {s.supplier?.sure ? <span className="shrink-0 rounded bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">{tr('Già presente')}</span>
                    : s.supplier ? canManage && <Button size="sm" loading={busy === s.vat} disabled={busy !== ''} onClick={() => void same(s)}>{tr('È lo stesso')}</Button>
                      : <Button size="sm" aria-label={tr('Aggiungi {{name}}', { name: s.name })} loading={busy === s.vat} disabled={busy !== ''} onClick={() => void add(s)}>{tr('Aggiungi')}</Button>}
                </li>
              ))}
            </ul>
            {data.total > data.results.length && <p className="text-muted">{tr('Primi {{n}} di {{total}}: scrivi il nome per trovare gli altri.', { n: data.results.length, total: data.total })}</p>}
          </>
        )}
      </div>
    </SidePanel>
  );
}
