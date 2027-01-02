import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Save } from 'lucide-react';
import { api, fieldErrorOf, type FieldError } from '../../api/client';
import { ChangePasswordForm } from '../../components/layout/ChangePasswordForm';
import { AgentProfileFields, profileApiToForm, profileFormToApi, type AgentProfileFormValue } from '../../components/records/AgentProfileFields';
import { AgentWarningsBanner, DISMISSED_WARNINGS_KEY } from '../../components/records/AgentWarningsBanner';
import { usePreference } from '../../context/PreferencesContext';
import { Button, CardHeader, cardClass, LoadError, PageSkeleton, useFormSnapshot, useToast } from '../../components/ui';
import { roleLabel, useAuth } from '../../context/AuthContext';
import { ExportProfileForm } from './ProfileBackupSection';
import { keepEdits } from '../../lib/keep-edits';
import { tr } from '../../i18n';

/** Propri dati anagrafici e fiscali: nome utente e ruolo li cambia solo l'amministratore. */
function ProfileForm({ onSaved }: { onSaved: () => void }) {
  const { refresh } = useAuth();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const focusField = searchParams.get('campo');
  const [f, setF] = useState<AgentProfileFormValue | null>(null);
  const [error, setError] = useState('');
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const { dirty, markSaved } = useFormSnapshot('account', f ?? {}, { enabled: Boolean(f) });
  const show = useCallback((p: Record<string, unknown>, sent?: AgentProfileFormValue) => {
    const v = profileApiToForm(p);
    setF((prev) => (sent && prev ? keepEdits(prev, sent, v) : v)); markSaved(v);
  }, [markSaved]);
  const load = useCallback(() => {
    setError('');
    api<{ profile: Record<string, unknown> }>('/api/users/me')
      .then((r) => show(r.profile))
      .catch((e) => setError((e as Error).message));
  }, [show]);
  useEffect(load, [load]);
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!f) return <PageSkeleton />;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const res = await api<{ profile: Record<string, unknown> }>('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify(profileFormToApi(f))
      });
      show(res.profile, f);
      toast.success(tr('I tuoi dati sono salvati.'));
      onSaved();
      void refresh();
    } catch (e2) {
      const fe = fieldErrorOf(e2);
      setErr(fe);
      if (!fe.field) toast.error(fe.text);
    } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="p-4 space-y-4">
      <AgentProfileFields
        value={f}
        onChange={setF}
        errOf={(k) => (err?.field === k ? err.text : undefined)}
        focusField={focusField}
        useAddressSearch
        hideMissingNotice
        idPrefix="me"
      />
      <div>
        <Button type="submit" variant="primary" loading={busy} disabled={!dirty} icon={<Save className="w-3.5 h-3.5" />}>
          {tr('Salva i miei dati')}
        </Button>
      </div>
    </form>
  );
}

/** Impostazioni → Profilo → Il mio account: propri dati e password. */
export function AccountPage() {
  const { user } = useAuth();
  const [statusVersion, setStatusVersion] = useState(0);
  const [dismissedWarnings, setDismissedWarnings] = usePreference<string[]>(DISMISSED_WARNINGS_KEY, []);
  const dismissedCount = Array.isArray(dismissedWarnings) ? dismissedWarnings.length : 0;
  return (
    <div className="space-y-4 max-w-5xl page-measure">
      <AgentWarningsBanner refreshKey={statusVersion} />
      {dismissedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <span>{dismissedCount === 1 ? tr('Hai 1 avviso nascosto nel gestionale.') : tr('Hai {{n}} avvisi nascosti nel gestionale.', { n: dismissedCount })}</span>
          <Button size="xs" onClick={() => setDismissedWarnings([])}>{tr('Ripristina tutti gli avvisi')}</Button>
        </div>
      )}
      <div className="grid lg:grid-cols-[2fr_1fr] items-start gap-4">
        <section className={cardClass}><CardHeader level={3} title={tr('I miei dati')} /><ProfileForm onSaved={() => setStatusVersion((v) => v + 1)} /></section>
        <section className={cardClass}>
          <CardHeader level={3} title={tr('Accesso')} />
          <div className="p-4 space-y-3">
            <div className="text-xs text-slate-600">{tr('Utente:')} <strong className="font-mono">{user?.username}</strong> · {user && roleLabel(user)}</div>
            <ChangePasswordForm />
          </div>
        </section>
      </div>
      {user && (
        <section className={cardClass}>
          <CardHeader level={3} title={tr('Esporta il mio profilo')} info={tr('Salva una copia completa dei tuoi dati (anagrafica, preferenze, mandati, clienti, pratiche e allegati) in un file .wattly-profilo.')} />
          <div className="p-4">
            <ExportProfileForm targetUserId={user.id} defaultLabel={user.fullName} />
          </div>
        </section>
      )}
    </div>
  );
}
