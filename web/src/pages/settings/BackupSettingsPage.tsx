import React, { useEffect, useState } from 'react';
import { HardDriveDownload, Play, Save } from 'lucide-react';
import { api, apiDownloadBlob } from '../../api/client';
import { useToast } from '../../components/ui';
import { locale, tr } from '../../i18n';

interface BackupResult {
  at: string; ok: boolean; dir: string; dbFile?: string; dbBytes?: number;
  filesCopied: number; filesChecked: number; removedSnapshots: number; durationMs: number; error?: string; trigger: string;
}
interface BackupStatus { dir: string; last: BackupResult | null; snapshots: Array<{ name: string; bytes: number }> }
interface BackupSettings { backupEnabled: boolean; backupHour: number; backupDir: string; backupKeep: number }

const mb = (b?: number) => (b ? tr('{{v}} MB', { v: (b / 1024 / 1024).toFixed(1) }) : '—');
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(locale) : '—');

/** Impostazioni → Copie di sicurezza (solo amministratore): copia automatica giornaliera, stato, copia immediata. */
export function BackupSettingsPage() {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [s, setS] = useState<BackupSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const toast = useToast();
  const [err, setErr] = useState('');

  const load = async () => {
    const [st, set] = await Promise.all([
      api<BackupStatus>('/api/io/backup/status'),
      api<{ settings: BackupSettings }>('/api/settings')
    ]);
    setStatus(st);
    setS({ backupEnabled: set.settings.backupEnabled, backupHour: set.settings.backupHour, backupDir: set.settings.backupDir, backupKeep: set.settings.backupKeep });
  };
  useEffect(() => { load().catch((e) => setErr((e as Error).message)); }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!s) return;
    setErr(''); setMsg('');
    try {
      await api('/api/settings', { method: 'PUT', body: JSON.stringify(s) });
      toast.success(tr('Impostazioni salvate.'));
      await load();
    } catch (e2) { setErr((e2 as Error).message); }
  };

  const runNow = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await api<BackupResult>('/api/io/backup/run', { method: 'POST' });
      toast.success(tr('Copia completata in {{v}} s: database {{dbBytes}}, {{filesCopied}} file nuovi o modificati.', { v: (r.durationMs / 1000).toFixed(1), dbBytes: mb(r.dbBytes), filesCopied: r.filesCopied }));
    } catch (e2) { setErr((e2 as Error).message); }
    finally { setBusy(false); await load().catch(() => undefined); }
  };

  if (!s || !status) return <div className="text-sm text-slate-500">{err || tr('Caricamento…')}</div>;
  const last = status.last;

  return (
    <div className="space-y-5 max-w-3xl text-sm">
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h2 className="font-bold text-slate-900 flex items-center gap-2"><HardDriveDownload className="w-4 h-4 text-sky-700" aria-hidden="true" /> {tr('Ultima copia di sicurezza')}</h2>
        {last ? (
          <div className={`p-3 rounded-lg border text-xs ${last.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
            <div className="font-bold">{last.ok ? tr('Riuscita') : tr('Non riuscita')} · {when(last.at)} · {tr(last.trigger)}</div>
            {last.ok
              ? <div>{tr('Database {{dbBytes}} · {{filesCopied}} file copiati su {{filesChecked}} controllati', { dbBytes: mb(last.dbBytes), filesCopied: last.filesCopied, filesChecked: last.filesChecked })}</div>
              : <div>{last.error}</div>}
          </div>
        ) : <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">{tr('Nessuna copia eseguita finora.')}</p>}
        <div className="text-xs text-slate-600">{tr('Cartella:')} <span className="font-mono break-all">{status.dir}</span></div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => void runNow()} disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 text-white font-bold text-xs cursor-pointer disabled:opacity-50">
            <Play className="w-4 h-4" aria-hidden="true" /> {busy ? tr('Copia in corso…') : tr('Esegui copia ora')}
          </button>
          <button onClick={() => apiDownloadBlob('/api/io/backup/db', {}, 'wattly.db')} className="px-4 py-2 rounded-lg border border-slate-300 font-bold text-xs cursor-pointer hover:bg-slate-50">
            {tr('Scarica il database su questo PC')}
          </button>
        </div>
          {err && <div role="alert" className="text-xs text-rose-800">{err}</div>}
        {status.snapshots.length > 0 && (
          <details className="text-xs">
            <summary className="cursor-pointer font-bold text-slate-700">{tr('Copie del database conservate ({{n}})', { n: status.snapshots.length })}</summary>
            <ul className="mt-2 space-y-0.5 font-mono text-slate-600">
              {status.snapshots.map((x) => <li key={x.name}>{x.name} · {mb(x.bytes)}</li>)}
            </ul>
          </details>
        )}
      </section>

      <form onSubmit={save} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
        <h2 className="font-bold text-sm text-slate-900">{tr('Copia automatica')}</h2>
        <label className="flex items-center gap-2 font-bold text-slate-700">
          <input type="checkbox" checked={s.backupEnabled} onChange={(e) => setS({ ...s, backupEnabled: e.target.checked })} />
          {tr('Esegui una copia ogni giorno')}
        </label>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="block font-bold text-slate-600">{tr('Dalle ore')}
            <select value={s.backupHour} onChange={(e) => setS({ ...s, backupHour: Number(e.target.value) })} className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-2 font-normal">
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
            </select>
          </label>
          <label className="block font-bold text-slate-600">{tr('Copie del database da tenere')}
            <input type="number" min={1} max={365} value={s.backupKeep} onChange={(e) => setS({ ...s, backupKeep: Number(e.target.value) })} className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-2 font-normal" />
          </label>
        </div>
        <label className="block font-bold text-slate-600">{tr('Cartella di destinazione (vuoto = cartella «backup» accanto all\'app)')}
          <input value={s.backupDir} onChange={(e) => setS({ ...s, backupDir: e.target.value })} placeholder={tr('Es. D:\\CopieGestionale oppure una cartella sincronizzata nel cloud')} className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-2 font-normal font-mono" />
        </label>
        <p className="text-slate-500">
          {tr('Consigliato: una cartella su un altro disco o sincronizzata (OneDrive, Google Drive) così la copia sopravvive a un guasto del PC. La copia contiene anche la chiave che protegge le password dei portali: conservarla in un posto sicuro. Per ripristinare una copia usare')} <span className="font-mono">{tr('ripristina_backup.ps1')}</span> {tr('a gestionale spento.')}
        </p>
        <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer">
          <Save className="w-4 h-4" aria-hidden="true" /> {tr('Salva')}
        </button>
      </form>
    </div>
  );
}
