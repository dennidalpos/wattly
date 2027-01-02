import React, { useEffect, useRef, useState } from 'react';
import { Download, Upload, UserCheck } from 'lucide-react';
import { useJobRunner, useResumedJob } from '../../api/jobs';
import { api, ApiError, fieldErrorOf, type FieldError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { Button, buttonClass, CardHeader, cardClass, Checkbox, Field, Input, Notice, Select, useToast } from '../../components/ui';
import { fmtDateTime, fmtNumber } from '../../lib/format';
import { tr } from '../../i18n';

interface UserOption { id: number; fullName: string; role: string }
interface ProfileCounts {
  clients: number;
  supplyPoints: number;
  contracts: number;
  mediaFiles: number;
  mandates: number;
  mandateFiles: number;
  portalAccounts: number;
  portalContracts: number;
  commissionPlans: number;
  preferences: number;
}
interface ProfilePreview {
  code: string;
  originalUser: { username: string | null; email: string | null; fullName: string; roleName: string };
  newRole: string;
  createdAt: string;
  counts: ProfileCounts;
  matchedUserId: number | null;
  defaultMode: 'existing' | 'create';
  users: Array<{ id: number; fullName: string; username: string | null; email: string | null; role: string }>;
}
interface ProfileRestoreResult {
  targetUserId: number;
  targetName: string;
  createdUser: boolean;
  restored: ProfileCounts;
  warnings: string[];
}

/** Pulsante/riquadro riusabile per esportare un profilo completo `.wattly-profilo`. */
export function ExportProfileForm({ targetUserId, defaultLabel }: { targetUserId: number; defaultLabel: string }) {
  const toast = useToast();
  const jobs = useJobRunner();
  const { hasPortals } = usePortal();
  const [filePassword, setFilePassword] = useState('');
  const [includePortalPassword, setIncludePortalPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<FieldError | null>(null);
  const withPortalSecrets = hasPortals && includePortalPassword;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (withPortalSecrets && filePassword.length < 10) {
      setErr({ field: 'filePassword', text: tr('Per includere le password dei portali serve una password del file di almeno 10 caratteri') });
      return;
    }
    setBusy(true);
    try {
      await jobs.download(
        '/api/system/profiles/export',
        {
          method: 'POST',
          body: JSON.stringify({
            userId: targetUserId,
            includePortalPassword: withPortalSecrets,
            filePassword,
            password: withPortalSecrets ? password : ''
          })
        }
      );
      toast.success(tr('Profilo «{{name}}» esportato.', { name: defaultLabel }));
      setPassword('');
    } catch (ex) {
      setErr(fieldErrorOf(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 text-xs">
      {hasPortals && (
        <Checkbox
          checked={includePortalPassword}
          onChange={(e) => setIncludePortalPassword(e.target.checked)}
          className="items-start"
        >
          <span>{tr('Includi le password salvate dei portali (richiede password del file)')}</span>
        </Checkbox>
      )}
      <Field
        label={withPortalSecrets ? tr('Password del file') : tr('Password del file (facoltativa)')}
        hint={tr('Almeno 10 caratteri')}
        error={err?.field === 'filePassword' && err.text}
      >
        <Input
          type="password"
          autoComplete="new-password"
          required={withPortalSecrets}
          value={filePassword}
          onChange={(e) => setFilePassword(e.target.value)}
        />
      </Field>
      {withPortalSecrets && (
        <Field label={tr('La tua password di Wattly')} error={err?.field === 'password' && err.text}>
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
      )}
      {err && !['filePassword', 'password'].includes(err.field) && <div role="alert" className="text-rose-700 font-medium">{err.text}</div>}
      <Button type="submit" loading={busy} icon={<Download className="w-4 h-4" aria-hidden="true" />}>
        {tr('Esporta profilo (.wattly-profilo)')}
      </Button>
    </form>
  );
}

/** Sezione Backup/Ripristino singoli profili agente (solo Amministratore). */
export function ProfileBackupSection() {
  const { user } = useAuth();
  const admin = user?.role === 'admin';
  const toast = useToast();
  const [users, setUsers] = useState<UserOption[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<number>(user?.id ?? 0);

  const [code, setCode] = useState('');
  const [locked, setLocked] = useState(false);
  const [filePassword, setFilePassword] = useState('');
  const [preview, setPreview] = useState<ProfilePreview | null>(null);
  const [mode, setMode] = useState<'existing' | 'create'>('create');
  const [targetUserId, setTargetUserId] = useState<string>('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [strategy, setStrategy] = useState<'merge' | 'replace'>('merge');
  const [adminPassword, setAdminPassword] = useState('');
  const [busy, setBusy] = useState('');
  /** Un ripristino partito non si ferma: fino alla fine non si annulla. */
  const [restoring, setRestoring] = useState(false);
  const [err, setErr] = useState<FieldError | null>(null);
  const [result, setResult] = useState<ProfileRestoreResult | null>(null);
  const activeCode = useRef('');
  const jobs = useJobRunner();
  const working = useRef('');
  working.current = busy;

  useEffect(() => {
    if (!admin) return;
    api<{ users: UserOption[] }>('/api/users/assignable')
      .then((r) => {
        setUsers(r.users);
        if (r.users.length && !selectedUserId) setSelectedUserId(r.users[0].id);
      })
      .catch(() => {});
  }, [admin, selectedUserId]);

  useEffect(() => () => {
    // Un controllo o un ripristino in corso continua: l'esito si trova nell'elenco in alto
    if (activeCode.current && !working.current) {
      void api('/api/system/profiles/import/cancel', { method: 'POST', body: JSON.stringify({ code: activeCode.current }) }).catch(() => {});
    }
  }, []);

  const applyPreview = (p: ProfilePreview) => {
    setPreview(p);
    setMode(p.defaultMode);
    setTargetUserId(p.matchedUserId ? String(p.matchedUserId) : '');
    setNewUsername(p.originalUser.username || '');
  };
  // Lasciato andare avanti da un'altra pagina: si aspetta l'esito, o lo si mostra se c'è già
  useResumedJob(['profile-open', 'profile-import'], (job) => {
    const running = job.kind === 'profile-import';
    activeCode.current = job.resume?.code ?? '';
    setCode(activeCode.current);
    setErr(null);
    setRestoring(running);
    setBusy(running ? tr('Ripristino in corso…') : tr('Controllo il file…'));
    const over = () => { activeCode.current = ''; setCode(''); };
    jobs.follow<ProfilePreview | ProfileRestoreResult>(job.id).then((r) => {
      if (running) { over(); setResult(r as ProfileRestoreResult); } else applyPreview(r as ProfilePreview);
    }).catch((ex) => {
      const fe = fieldErrorOf(ex);
      setErr(fe);
      if (fe.field === 'filePassword') setLocked(true); else over();
    }).finally(() => { setBusy(''); setRestoring(false); });
  });

  if (!admin) return null;

  const resetImport = () => {
    jobs.stop();
    if (activeCode.current) {
      void api('/api/system/profiles/import/cancel', { method: 'POST', body: JSON.stringify({ code: activeCode.current }) }).catch(() => {});
      activeCode.current = '';
    }
    setCode('');
    setLocked(false);
    setFilePassword('');
    setPreview(null);
    setErr(null);
    setAdminPassword('');
    setNewPassword('');
  };

  const openUploaded = async (id: string, pwd: string) => {
    setErr(null);
    setBusy(tr('Controllo il file…'));
    try {
      const p = await jobs.run<ProfilePreview>('/api/system/profiles/import/open', {
        method: 'POST',
        body: JSON.stringify({ code: id, filePassword: pwd })
      });
      applyPreview(p);
    } catch (ex) {
      if ((ex as Error).name === 'AbortError') return;
      const fe = fieldErrorOf(ex);
      setErr(fe);
      if (fe.field !== 'filePassword' || (ex instanceof ApiError && ex.status === 410)) {
        activeCode.current = '';
        setCode('');
        setLocked(false);
        setPreview(null);
      }
    } finally {
      setBusy('');
    }
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    resetImport();
    setResult(null);
    setBusy(tr('Carico il file…'));
    try {
      const r = await api<{ code: string; locked: boolean }>('/api/system/profiles/import', {
        method: 'POST',
        body: file,
        headers: { 'Content-Type': 'application/octet-stream' }
      });
      activeCode.current = r.code;
      setCode(r.code);
      setLocked(r.locked);
      if (!r.locked) await openUploaded(r.code, '');
    } catch (ex) {
      setErr(fieldErrorOf(ex));
    } finally {
      setBusy('');
    }
  };

  const confirmRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview) return;
    setErr(null);
    setRestoring(true);
    setBusy(tr('Ripristino in corso…'));
    try {
      const r = await jobs.run<ProfileRestoreResult>('/api/system/profiles/import/confirm', {
        method: 'POST',
        body: JSON.stringify({
          code: preview.code,
          mode,
          targetUserId: mode === 'existing' ? Number(targetUserId) : null,
          newUsername: mode === 'create' ? newUsername.trim() : undefined,
          newPassword: mode === 'create' ? newPassword : undefined,
          strategy,
          password: adminPassword
        })
      });
      activeCode.current = '';
      setCode('');
      setPreview(null);
      setAdminPassword('');
      setNewPassword('');
      setResult(r);
      toast.success(tr('Profilo ripristinato su «{{name}}».', { name: r.targetName }));
    } catch (ex) {
      setErr(fieldErrorOf(ex));
    } finally {
      setBusy('');
      setRestoring(false);
    }
  };

  const selectedLabel = users.find((u) => u.id === selectedUserId)?.fullName || user?.fullName || '';

  return (
    <section className={cardClass}>
      <CardHeader
        level={3}
        title={tr('Esporta o ripristina un singolo profilo')}
        info={tr('Il ripristino di un profilo conserva il proprietario originale (abbinandolo all\'agente corrispondente o creandolo nuovo), senza assegnare i dati ad Admin.')}
      />
      <div className="p-4 space-y-5 text-xs">
        {/* Export */}
        <div className="space-y-3">
          <h4 className="font-semibold text-slate-900">{tr('Esporta un profilo')}</h4>
          <Field label={tr('Utente da esportare')} className="max-w-sm">
            <Select value={String(selectedUserId)} onChange={(e) => setSelectedUserId(Number(e.target.value))}>
              {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
            </Select>
          </Field>
          {selectedUserId > 0 && <ExportProfileForm targetUserId={selectedUserId} defaultLabel={selectedLabel} />}
        </div>

        <hr className="border-line" />

        {/* Import */}
        <div className="space-y-3">
          <h4 className="font-semibold text-slate-900">{tr('Ripristina un profilo da file')}</h4>
          <div className="flex flex-wrap items-center gap-2">
            <label className={buttonClass('secondary', 'md', busy ? 'opacity-50' : '')}>
              <Upload className="w-4 h-4" aria-hidden="true" />
              {code ? tr('Scegli un altro file') : tr('Scegli file .wattly-profilo')}
              <input
                type="file"
                accept=".wattly-profilo"
                className="sr-only"
                disabled={Boolean(busy)}
                onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ''; }}
              />
            </label>
            {code && !restoring && <Button size="sm" onClick={resetImport}>{tr('Annulla')}</Button>}
          </div>

          {locked && !preview && (
            <form onSubmit={(e) => { e.preventDefault(); void openUploaded(code, filePassword); }} className="flex flex-wrap items-end gap-2">
              <Field label={tr('Password del file')} error={err?.field === 'filePassword' && err.text} className="w-64">
                <Input type="password" autoComplete="off" required value={filePassword} onChange={(e) => setFilePassword(e.target.value)} />
              </Field>
              <Button type="submit" variant="primary" loading={Boolean(busy)}>{tr('Apri il file')}</Button>
            </form>
          )}

          {err && !preview && !(locked && err.field === 'filePassword') && <div role="alert" className="text-rose-700 font-medium">{err.text}</div>}
          {busy && !preview && <p role="status" className="text-muted">{busy}</p>}

          {preview && (
            <form onSubmit={(e) => void confirmRestore(e)} className="rounded-md border border-line bg-head p-4 space-y-3">
              <div className="flex items-start gap-2">
                <UserCheck className="w-4 h-4 text-brand shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-slate-900">
                    {tr('Profilo originale: {{name}}', { name: preview.originalUser.fullName })}
                    {preview.originalUser.username && <span className="font-mono text-muted ml-1">({preview.originalUser.username})</span>}
                  </div>
                  <div className="text-muted">
                    {fmtDateTime(preview.createdAt)} · {preview.originalUser.roleName}
                  </div>
                  <div className="text-slate-700 mt-1">
                    {tr('Clienti: {{clients}} · Forniture: {{sp}} · Pratiche: {{contracts}} · Mandati: {{mandates}} · Allegati: {{media}}', {
                      clients: fmtNumber(preview.counts.clients),
                      sp: fmtNumber(preview.counts.supplyPoints),
                      contracts: fmtNumber(preview.counts.contracts),
                      mandates: fmtNumber(preview.counts.mandates),
                      media: fmtNumber(preview.counts.mediaFiles + preview.counts.mandateFiles)
                    })}
                  </div>
                </div>
              </div>

              <fieldset className="space-y-2">
                <legend className="font-semibold text-slate-700 mb-1">{tr('Utente di destinazione')}</legend>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" name="profile-mode" checked={mode === 'existing'} onChange={() => setMode('existing')} />
                  {tr('Ripristina su un utente esistente')}
                </label>
                {mode === 'existing' && (
                  <Field label={tr('Utente')} error={err?.field === 'targetUserId' && err.text} className="max-w-sm pl-5">
                    <Select required value={targetUserId} onChange={(e) => setTargetUserId(e.target.value)}>
                      <option value="">{tr('— scegli l\'utente —')}</option>
                      {preview.users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.fullName}{u.username ? ` (${u.username})` : ''}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" name="profile-mode" checked={mode === 'create'} onChange={() => setMode('create')} />
                  {tr('Crea un nuovo utente con i dati originali del profilo')}
                </label>
                {mode === 'create' && (
                  <div className="grid sm:grid-cols-2 gap-3 pl-5 max-w-xl">
                    <p className="sm:col-span-2 text-muted">{tr('Ruolo: {{role}}. Si cambia in Impostazioni → Utenti → Elenco degli utenti.', { role: preview.newRole })}</p>
                    <Field label={tr('Nome utente del nuovo utente')} error={err?.field === 'newUsername' && err.text}>
                      <Input required value={newUsername} onChange={(e) => setNewUsername(e.target.value)} />
                    </Field>
                    <Field label={tr('Password provvisoria')} error={err?.field === 'newPassword' && err.text}>
                      <Input type="password" autoComplete="new-password" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                    </Field>
                  </div>
                )}
              </fieldset>

              {mode === 'existing' && (
                <fieldset className="space-y-1.5">
                  <legend className="font-semibold text-slate-700 mb-1">{tr('Come applicare i dati')}</legend>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="profile-strategy" checked={strategy === 'merge'} onChange={() => setStrategy('merge')} />
                    {tr('Unisci ai dati già presenti (aggiunge ciò che manca)')}
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="profile-strategy" checked={strategy === 'replace'} onChange={() => setStrategy('replace')} />
                    {tr('Sostituisci interamente i dati di questo utente (non tocca gli altri)')}
                  </label>
                </fieldset>
              )}

              <Field label={tr('La tua password di Wattly')} error={err?.field === 'password' && err.text} className="max-w-xs">
                <Input type="password" autoComplete="current-password" required value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} />
              </Field>

              {err && !['targetUserId', 'newUsername', 'newPassword', 'password', 'filePassword'].includes(err.field) && (
                <div role="alert" className="text-rose-700 font-medium">{err.text}</div>
              )}

              <Button type="submit" variant="primary" loading={Boolean(busy)}>
                {tr('Ripristina profilo')}
              </Button>
            </form>
          )}

          {result && (
            <Notice tone="success" role="status" title={result.createdUser ? tr('Nuovo utente «{{name}}» creato e profilo ripristinato.', { name: result.targetName }) : tr('Profilo ripristinato su «{{name}}».', { name: result.targetName })}>
              <div>
                {tr('Clienti: {{clients}} · Forniture: {{sp}} · Pratiche: {{contracts}} · Mandati: {{mandates}} · Allegati: {{media}}', {
                  clients: fmtNumber(result.restored.clients),
                  sp: fmtNumber(result.restored.supplyPoints),
                  contracts: fmtNumber(result.restored.contracts),
                  mandates: fmtNumber(result.restored.mandates),
                  media: fmtNumber(result.restored.mediaFiles + result.restored.mandateFiles)
                })}
              </div>
              {result.warnings.length > 0 && (
                <ul className="list-disc pl-4 mt-1 text-amber-800">
                  {result.warnings.map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              )}
            </Notice>
          )}
        </div>
      </div>
    </section>
  );
}
