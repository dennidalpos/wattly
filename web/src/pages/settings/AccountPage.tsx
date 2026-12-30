import React, { useCallback, useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { api, fieldErrorOf, type FieldError } from '../../api/client';
import { ChangePasswordForm } from '../../components/layout/ChangePasswordForm';
import { AddressSearch } from '../../components/address/AddressSearch';
import { Button, CardHeader, cardClass, Field, Input, LoadError, PageSkeleton, useFormSnapshot, useToast } from '../../components/ui';
import { roleLabel, useAuth } from '../../context/AuthContext';
import { ExportProfileForm } from './ProfileBackupSection';
import { tr } from '../../i18n';

type Profile = Record<string, string>;

/** Propri dati anagrafici: nome utente e ruolo li cambia solo l'amministratore. */
function ProfileForm() {
  const { refresh } = useAuth();
  const toast = useToast();
  const [f, setF] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const { dirty, markSaved } = useFormSnapshot('account', f ?? {}, { enabled: Boolean(f) });
  const show = useCallback((p: Record<string, string | null>) => {
    const v = Object.fromEntries(Object.entries(p).map(([k, x]) => [k, x ?? '']));
    setF(v); markSaved(v);
  }, [markSaved]);
  const load = useCallback(() => { setError(''); api<{ profile: Record<string, string | null> }>('/api/users/me').then((r) => show(r.profile)).catch((e) => setError((e as Error).message)); }, [show]);
  useEffect(load, [load]);
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!f) return <PageSkeleton />;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      show((await api<{ profile: Record<string, string | null> }>('/api/users/me', { method: 'PATCH', body: JSON.stringify(f) })).profile);
      toast.success(tr('I tuoi dati sono salvati.'));
      void refresh();
    } catch (e2) {
      const fe = fieldErrorOf(e2);
      setErr(fe);
      if (!fe.field) toast.error(fe.text);
    } finally { setBusy(false); }
  };
  const txt = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, className = '') => (
    <Field label={label} error={err?.field === k && err.text} className={className}><Input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} /></Field>
  );
  return (
    <form onSubmit={save} className="p-4 grid sm:grid-cols-6 gap-3">
      {txt('nome', tr('Nome'), {}, 'sm:col-span-3')}
      {txt('cognome', tr('Cognome'), {}, 'sm:col-span-3')}
      {txt('ragioneSociale', tr('Ragione sociale (se lavori come ditta o società)'), {}, 'sm:col-span-6')}
      {txt('codiceFiscale', tr('Codice fiscale'), { className: 'font-mono uppercase', maxLength: 16 }, 'sm:col-span-3')}
      {txt('vatNumber', tr('Partita IVA'), { className: 'font-mono', maxLength: 13 }, 'sm:col-span-3')}
      {txt('cellulare', tr('Cellulare'), { type: 'tel' }, 'sm:col-span-3')}
      {txt('email', tr('Email (vale anche per l\'accesso)'), { type: 'email' }, 'sm:col-span-3')}
      {txt('phone', tr('Telefono'), { type: 'tel' }, 'sm:col-span-3')}
      {txt('pec', 'PEC', { type: 'email' }, 'sm:col-span-3')}
      <Field label={tr('Via / piazza')} className="sm:col-span-4">
        <AddressSearch value={{ via: f.indirizzoVia, civico: f.indirizzoCiv, cap: f.indirizzoCap, comune: f.indirizzoComune, provincia: f.indirizzoProv }} onVia={(v) => setF({ ...f, indirizzoVia: v })}
          onPick={(a) => setF({ ...f, indirizzoVia: a.via, indirizzoCiv: a.civico, indirizzoCap: a.cap, indirizzoComune: a.comune, indirizzoProv: a.provincia })} />
      </Field>
      {txt('indirizzoCiv', tr('Civico'), {}, 'sm:col-span-2')}
      {txt('indirizzoCap', 'CAP', { inputMode: 'numeric', maxLength: 5 }, 'sm:col-span-2')}
      {txt('indirizzoComune', tr('Comune'), {}, 'sm:col-span-3')}
      {txt('indirizzoProv', tr('Prov.'), { maxLength: 2, className: 'uppercase' }, 'sm:col-span-1')}
      {txt('iban', tr('IBAN (per le provvigioni)'), { className: 'font-mono uppercase' }, 'sm:col-span-3')}
      {txt('enasarco', tr('Posizione Enasarco'), {}, 'sm:col-span-3')}
      <div className="sm:col-span-6"><Button type="submit" variant="primary" loading={busy} disabled={!dirty} icon={<Save className="w-3.5 h-3.5" />}>{tr('Salva i miei dati')}</Button></div>
    </form>
  );
}

/** Impostazioni → Profilo → Il mio account: propri dati e password. */
export function AccountPage() {
  const { user } = useAuth();
  return (
    <div className="space-y-4 max-w-5xl page-measure">
      <div className="grid lg:grid-cols-[2fr_1fr] items-start gap-4">
        <section className={cardClass}><CardHeader level={3} title={tr('I miei dati')} /><ProfileForm /></section>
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
