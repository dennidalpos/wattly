import React, { useEffect, useState } from 'react';
import { FolderOpen, Play, Save, Trash2 } from 'lucide-react';
import { api, fieldErrorOf, type FieldError } from '../../api/client';
import { Notice, Checkbox, Button, Field, IconButton, Input, LoadError, PageSkeleton, Select, useFormSnapshot, useToast, CardHeader, cardClass } from '../../components/ui';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useFolderPicker } from '../../components/ui/FolderPickerModal';
import { useDownload } from '../../components/files/useDownload';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { locale, tr } from '../../i18n';
import { RestoreSection } from './RestoreSection';
import { ProfileBackupSection } from './ProfileBackupSection';

interface BackupResult {
  at: string; ok: boolean; dir: string; dbFile?: string; dbBytes?: number;
  filesCopied: number; filesLinked?: number; filesChecked: number; removedSnapshots: number; durationMs: number; error?: string; trigger: string;
  slot?: number; format?: 2 | 1; backupFolder?: string;
}
interface SnapshotInfo { name: string; bytes: number; totalBytes?: number; slot?: number | null; format?: 2 | 1; createdAt?: string; otherPc?: string }
interface BackupStatus { dir: string; /** Cartella scelta, non quella accanto ai dati. */ chosen: boolean; last: BackupResult | null; snapshots: SnapshotInfo[] }
interface BackupSettings { backupEnabled: boolean; backupHour: number; backupDir: string; backupKeep: number }

const pick = (s: BackupSettings): BackupSettings => ({ backupEnabled: s.backupEnabled, backupHour: s.backupHour, backupDir: s.backupDir, backupKeep: s.backupKeep });

const mb = (b?: number) => (b ? tr('{{v}} MB', { v: (b / 1024 / 1024).toFixed(1) }) : '—');
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(locale) : '—');

/** Impostazioni → Dati → Copie di sicurezza (permesso backup.manage): copia automatica giornaliera, stato, copia immediata, gestione copie e selettore cartella. */
export function BackupSettingsPage() {
  const { hasPortals } = usePortal();
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [s, setS] = useState<BackupSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  // La cartella la cambia e le copie le gestisce solo il ruolo Amministratore: lo stesso controllo è sul server
  const admin = useAuth().user?.role === 'admin';
  const toast = useToast();
  const confirm = useConfirm();
  const download = useDownload();
  const folderPicker = useFolderPicker(admin);
  const [loadError, setLoadError] = useState('');
  const [err, setErr] = useState('');
  const [saveErr, setSaveErr] = useState<FieldError | null>(null);

  const { markSaved } = useFormSnapshot('backup-settings', s, { enabled: s != null });

  const readStatus = async () => setStatus(await api<BackupStatus>('/api/io/backup/status'));
  const show = (settings: BackupSettings) => { const v = pick(settings); setS(v); markSaved(v); };
  const load = () => {
    setLoadError('');
    Promise.all([api<{ settings: BackupSettings }>('/api/settings'), readStatus()]).then(([r]) => show(r.settings)).catch((e) => setLoadError((e as Error).message));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps -- solo all'apertura

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!s) return;
    setSaveErr(null);
    try {
      show((await api<{ settings: BackupSettings }>('/api/settings', { method: 'PUT', body: JSON.stringify(admin ? s : { ...s, backupDir: undefined }) })).settings);
      toast.success(tr('Impostazioni salvate.'));
      await readStatus();
      setRefreshKey((k) => k + 1);
    } catch (e2) { setSaveErr(fieldErrorOf(e2)); }
  };

  const runNow = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api<BackupResult>('/api/io/backup/run', { method: 'POST' });
      toast.success(tr('Copia completata in {{v}} s: database {{dbBytes}}, {{filesCopied}} file nuovi o modificati.', { v: (r.durationMs / 1000).toFixed(1), dbBytes: mb(r.dbBytes), filesCopied: r.filesCopied }));
    } catch (e2) { setErr((e2 as Error).message); }
    finally { setBusy(false); await readStatus().catch(() => undefined); setRefreshKey((k) => k + 1); }
  };

  const deleteSnapshot = async (snap: SnapshotInfo) => {
    const msg = [
      tr('Verrà eliminata definitivamente la copia "{{name}}"{{date}}.', { name: snap.name, date: snap.createdAt ? ` (${when(snap.createdAt)})` : '' }),
      tr('I file collegati tramite hardlink nelle altre copie conservate restano integri.'),
      tr('Questa operazione non si può annullare.')
    ].join('\n');
    if (!(await confirm({ title: tr('Eliminare questa copia di sicurezza?'), message: msg, confirmLabel: tr('Elimina copia'), danger: true }))) return;
    try {
      const r = await api<{ deleted: string[]; failed: Array<{ name: string; error: string }> }>('/api/system/restore/copies/delete', {
        method: 'POST',
        body: JSON.stringify({ folder: '', copies: [snap.name] })
      });
      if (r.deleted.length) toast.success(tr('Copia di sicurezza eliminata.'));
      if (r.failed.length) toast.error(tr('Copia non eliminata: {{message}}', { message: r.failed[0].error }));
      await readStatus();
      setRefreshKey((k) => k + 1);
    } catch (e2) {
      toast.error(tr('Copia non eliminata: {{message}}', { message: (e2 as Error).message }));
    }
  };

  const browseDest = async () => {
    const picked = await folderPicker.pick({ initialDir: s?.backupDir || status?.dir || '', title: tr('Scegli la cartella di destinazione dei backup') });
    if (picked && s) setS({ ...s, backupDir: picked });
  };

  if (loadError) return <LoadError message={loadError} onRetry={load} />;
  if (!s || !status) return <PageSkeleton />;
  const last = status.last;

  return (
    <div className="space-y-5 max-w-3xl page-measure text-sm">
      <section className={cardClass}>
        <CardHeader level={3} title={tr('Ultima copia di sicurezza')} />
        <div className="p-4 space-y-3">
          {last ? (
            <Notice tone={last.ok ? 'success' : 'error'} title={<>{last.ok ? tr('Riuscita') : tr('Non riuscita')} · {when(last.at)} · {tr(last.trigger)}</>}>
              {last.ok
                ? <div>{last.filesLinked
                    ? tr('Database {{dbBytes}} · {{filesCopied}} copiati, {{filesLinked}} collegati (hardlink) su {{filesChecked}} controllati', { dbBytes: mb(last.dbBytes), filesCopied: last.filesCopied, filesLinked: last.filesLinked, filesChecked: last.filesChecked })
                    : tr('Database {{dbBytes}} · {{filesCopied}} file copiati su {{filesChecked}} controllati', { dbBytes: mb(last.dbBytes), filesCopied: last.filesCopied, filesChecked: last.filesChecked })}</div>
                : <div>{last.error}</div>}
            </Notice>
          ) : <Notice tone="warning">{tr('Nessuna copia eseguita finora.')}</Notice>}
          {!status.chosen && <Notice tone="warning" title={tr('Cartella da scegliere')}>{tr('Per ora le copie si fanno accanto ai dati, sullo stesso disco: un guasto del PC può cancellare gli uni e le altre.')}</Notice>}
          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
            <span>{tr('Cartella:')} <span className="font-mono break-all">{status.dir}</span></span>
            {admin && folderPicker.nativePicker && (
              <Button size="xs" onClick={() => void folderPicker.openExplorer(status.dir)} icon={<FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />}>
                {tr('Apri cartella')}
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void runNow()} disabled={busy} variant="primary">
              <Play className="w-4 h-4" aria-hidden="true" /> {busy ? tr('Copia in corso…') : tr('Esegui copia ora')}
            </Button>
            <Button onClick={() => download('/api/io/backup/db', 'wattly.db')}>
              {tr('Scarica il database su questo PC')}
            </Button>
          </div>
            {err && <div role="alert" className="text-xs text-rose-800">{err}</div>}
          {status.snapshots.length > 0 && (
            <details open className="text-xs">
              <summary className="cursor-pointer font-semibold text-slate-700">{tr('Copie conservate ({{n}})', { n: status.snapshots.length })}</summary>
              <ul className="mt-2 space-y-1 font-mono text-slate-600">
                {status.snapshots.map((x) => (
                  <li key={x.name} className="flex flex-wrap items-center gap-2">
                    {x.slot != null && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-100 text-brand font-semibold">
                        #{String(x.slot).padStart(2, '0')}
                      </span>
                    )}
                    <span className="break-all">{x.name}</span>
                    <span className="text-muted">· DB {mb(x.bytes)}{x.totalBytes && x.totalBytes > x.bytes ? ` / ${mb(x.totalBytes)}` : ''}</span>
                    {x.otherPc && <span className="font-sans text-amber-800">{tr('Di un\'altra installazione: {{name}}', { name: x.otherPc })}</span>}
                    {admin && (
                      <IconButton
                        danger
                        label={tr('Elimina copia {{name}}', { name: x.name })}
                        title={tr('Elimina copia')}
                        onClick={() => void deleteSnapshot(x)}
                        className="ml-auto font-sans"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </IconButton>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </section>

      <form onSubmit={save} className={cardClass}>
        <CardHeader level={3} title={tr('Copia automatica')} />
        <div className="p-4 space-y-3 text-xs">
          <Checkbox checked={s.backupEnabled} onChange={(e) => setS({ ...s, backupEnabled: e.target.checked })} className="font-semibold text-slate-700">
            {tr('Esegui una copia ogni giorno')}
          </Checkbox>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label={tr('Dalle ore')}><Select value={s.backupHour} onChange={(e) => setS({ ...s, backupHour: Number(e.target.value) })} >
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
              </Select>
            </Field>
            <Field label={tr('Copie di sicurezza da tenere')} error={saveErr?.field === 'backupKeep' && saveErr.text}><Input type="number" min={1} max={365} value={s.backupKeep} onChange={(e) => setS({ ...s, backupKeep: Number(e.target.value) })}  />
            </Field>
          </div>
          <div className="flex items-start gap-2">
            <Field
              className="flex-1 min-w-0"
              label={tr('Cartella di destinazione')}
              error={saveErr?.field === 'backupDir' && saveErr.text}
              hint={admin ? tr('Finché è vuota, le copie si fanno accanto ai dati.') : tr('La cambia solo un Amministratore: qui finiscono tutti i dati, con la chiave delle password.')}
              info={tr('Meglio un altro disco o una cartella sincronizzata (OneDrive, Google Drive): la copia sopravvive a un guasto del PC.')}
            >
              <Input
                value={s.backupDir}
                readOnly={!admin}
                onChange={(e) => setS({ ...s, backupDir: e.target.value })}
                placeholder={tr('Es. D:\\CopieGestionale oppure una cartella sincronizzata nel cloud')}
                className={`font-mono ${admin ? '' : 'bg-slate-100'}`}
              />
            </Field>
            {admin && (
              <Button
                type="button"
                loading={folderPicker.picking}
                onClick={() => void browseDest()}
                icon={<FolderOpen className="w-4 h-4" aria-hidden="true" />}
                className="shrink-0 mt-6"
              >
                {tr('Sfoglia…')}
              </Button>
            )}
          </div>
          <p className="text-slate-700">{hasPortals ? tr('La copia contiene la chiave delle password dei portali: conservala in un posto sicuro.') : tr('La copia contiene la chiave delle password salvate: conservala in un posto sicuro.')}</p>
          {saveErr && !['backupKeep', 'backupDir'].includes(saveErr.field) && <div role="alert" className="text-rose-700 font-medium">{saveErr.text}</div>}
          <Button type="submit" variant="primary">
            <Save className="w-4 h-4" aria-hidden="true" /> {tr('Salva')}
          </Button>
        </div>
      </form>

      <RestoreSection dir={status.dir} refreshKey={refreshKey} onCopiesChanged={() => void readStatus()} />
      <ProfileBackupSection />
      {folderPicker.dialog}
    </div>
  );
}
