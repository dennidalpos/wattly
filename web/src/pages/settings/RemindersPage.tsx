import React, { useEffect, useState } from 'react';
import { Save, Send } from 'lucide-react';
import { api, fieldErrorOf, type FieldError } from '../../api/client';
import { PausedNotice } from '../../components/layout/RestoreOutcomeNotice';
import { Notice, Button, CardHeader, Checkbox, Field, Input, LoadError, PageSkeleton, Select, cardClass, useFormSnapshot, useToast } from '../../components/ui';
import { locale, tr } from '../../i18n';

interface MailSettings { enabled: boolean; hour: number; host: string; port: number; security: 'ssl' | 'starttls' | 'none'; user: string; from: string; appUrl: string }
interface Run { at: string; ok: boolean; sent: number; items: number; withoutEmail: string[]; error?: string }
interface Status { settings: MailSettings & { hasPassword: boolean }; last: Run | null; preview: Array<{ name: string; hasEmail: boolean; items: number }>; paused: boolean }

/** Porta abituale di ogni tipo di cifratura: si propone quando si cambia la scelta. */
const PORTS = { ssl: 465, starttls: 587, none: 25 };

/** Impostazioni → Azienda → Avvisi email: casella di invio, prova, stato e scadenze da mandare agli agenti. */
export function RemindersPage() {
  const toast = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [s, setS] = useState<(MailSettings & { password: string }) | null>(null);
  const [loadError, setLoadError] = useState('');
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'run'>('');
  const [to, setTo] = useState('');
  const { markSaved } = useFormSnapshot('reminders', s, { enabled: s != null });
  const errOf = (k: string) => err?.field === k && err.text;

  const show = (r: Status) => {
    const { hasPassword: _saved, ...rest } = r.settings;
    const form = { ...rest, password: '' };
    setStatus(r); setS(form); markSaved(form);
  };
  const load = () => {
    setLoadError('');
    api<Status>('/api/reminders').then(show).catch((e) => setLoadError((e as Error).message));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps -- solo all'apertura della pagina

  const act = async (kind: 'save' | 'test' | 'run', fn: () => Promise<void>) => {
    setErr(null); setBusy(kind);
    try { await fn(); } catch (e) {
      const fe = fieldErrorOf(e);
      if (fe.field) setErr(fe); else toast.error(fe.text);
    } finally { setBusy(''); }
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!s) return;
    void act('save', async () => {
      const { password, ...rest } = s;
      show(await api<Status>('/api/reminders', { method: 'PUT', body: JSON.stringify(password ? { ...rest, password } : rest) }));
      toast.success(tr('Impostazioni salvate.'));
    });
  };
  const test = () => act('test', async () => {
    await api('/api/reminders/test', { method: 'POST', body: JSON.stringify({ to }) });
    toast.success(tr('Messaggio di prova inviato a {{to}}.', { to }));
  });
  const run = () => act('run', async () => {
    try {
      const r = await api<Run>('/api/reminders/run', { method: 'POST' });
      toast.success(tr('Email inviate: {{sent}} · scadenze segnalate: {{items}}', { sent: r.sent, items: r.items }));
    } finally {
      const r = await api<Status>('/api/reminders').catch(() => null);
      if (r) setStatus(r);
    }
  });

  if (loadError) return <LoadError message={loadError} onRetry={load} />;
  if (!s || !status) return <PageSkeleton />;
  const { last, preview } = status;
  const ready = Boolean(status.settings.host && status.settings.from);

  return (
    <div className="space-y-4 max-w-3xl page-measure">
      {status.paused && status.settings.enabled && <PausedNotice title={tr('Avvisi automatici in pausa dopo un ripristino')} />}
      <form onSubmit={save} className={cardClass}>
        <CardHeader level={3}
          title={tr('Avvisi delle scadenze per email')}
          info={tr('Ogni agente riceve al massimo un\'email al giorno, con le forniture e i documenti d\'identità dei propri clienti che scadono entro 120, 60 o 30 giorni. Ogni scadenza è segnalata una volta a 120 giorni, una a 60 e una a 30. Ai clienti non viene scritto nulla.')}
        />
        <div className="p-4 space-y-3 text-xs">
          <Checkbox checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} className="font-semibold text-slate-700">
            {tr('Manda gli avvisi ogni giorno')}
          </Checkbox>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label={tr('Dalle ore')}>
              <Select value={s.hour} onChange={(e) => setS({ ...s, hour: Number(e.target.value) })}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
              </Select>
            </Field>
            <Field label={tr('Mittente')} error={errOf('from')}><Input type="email" value={s.from} onChange={(e) => setS({ ...s, from: e.target.value })} placeholder="avvisi@example.com" /></Field>
            <Field label={tr('Server di posta (SMTP)')} error={errOf('host')} info={tr('Lo indica il fornitore della casella, di solito alla voce «posta in uscita».')}><Input value={s.host} onChange={(e) => setS({ ...s, host: e.target.value })} placeholder="smtp.example.com" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('Cifratura')}>
                <Select value={s.security} onChange={(e) => { const v = e.target.value as MailSettings['security']; setS({ ...s, security: v, port: PORTS[v] }); }}>
                  <option value="ssl">SSL/TLS</option>
                  <option value="starttls">STARTTLS</option>
                  <option value="none">{tr('Nessuna (solo server interno)')}</option>
                </Select>
              </Field>
              <Field label={tr('Porta')} error={errOf('port')}><Input type="number" min={1} max={65535} value={s.port} onChange={(e) => setS({ ...s, port: Number(e.target.value) })} /></Field>
            </div>
            <Field label={tr('Utente della casella')} error={errOf('user')}><Input value={s.user} autoComplete="off" onChange={(e) => setS({ ...s, user: e.target.value })} /></Field>
            <Field
              label={tr('Password della casella')} error={errOf('password')}
              hint={status.settings.hasPassword ? tr('Già salvata: scrivila solo per cambiarla') : undefined}
              info={tr('Viene cifrata. Se cambi server, porta, cifratura o utente va scritta di nuovo. Con Gmail e Outlook serve di solito una «password per le app».')}
            >
              <Input type="password" value={s.password} autoComplete="new-password" onChange={(e) => setS({ ...s, password: e.target.value })} />
            </Field>
            <Field className="sm:col-span-2" label={tr('Indirizzo del gestionale')} error={errOf('appUrl')} info={tr('Quello con cui gli agenti aprono Wattly: serve per i collegamenti alle schede nel messaggio. Vuoto = nessun collegamento.')}><Input value={s.appUrl} onChange={(e) => setS({ ...s, appUrl: e.target.value })} placeholder="http://192.168.1.10:3000" /></Field>
          </div>
          <Button type="submit" variant="primary" size="sm" loading={busy === 'save'} icon={<Save className="w-3.5 h-3.5" />}>{tr('Salva')}</Button>
        </div>
      </form>

      <section className={cardClass}>
        <CardHeader level={3} title={tr('Prova e invio')} info={tr('Usano le impostazioni salvate.')} />
        <div className="p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-end gap-2">
            <Field label={tr('Manda una prova a')} error={errOf('to')} className="w-64"><Input type="email" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            <Button size="sm" onClick={() => void test()} loading={busy === 'test'} disabled={!ready || !to || busy !== ''} icon={<Send className="w-3.5 h-3.5" />}>{tr('Invia la prova')}</Button>
          </div>
          {last && (
            <Notice tone={last.ok ? 'success' : 'error'} title={<>{tr('Ultimo invio')}: {new Date(last.at).toLocaleString(locale)}</>}>
              <div>{tr('Email inviate: {{sent}} · scadenze segnalate: {{items}}', { sent: last.sent, items: last.items })}</div>
              {last.error && <div>{tr(last.error)}</div>}
            </Notice>
          )}
          <div className="font-semibold text-slate-700">{tr('Da segnalare adesso')}</div>
          {preview.length === 0
            ? <p className="text-muted">{tr('Nessuna scadenza nuova.')}</p>
            : (
              <ul className="space-y-1">
                {preview.map((p) => (
                  <li key={p.name}>
                    <strong>{p.name}</strong>: {p.items}
                    {!p.hasEmail && <span className="text-amber-800"> · {tr('senza email nella scheda utente: non riceve nulla')}</span>}
                  </li>
                ))}
              </ul>
            )}
          <Button size="sm" onClick={() => void run()} loading={busy === 'run'} disabled={!ready || !preview.some((p) => p.hasEmail) || busy !== ''} icon={<Send className="w-3.5 h-3.5" />}>{tr('Manda ora gli avvisi agli agenti')}</Button>
        </div>
      </section>
    </div>
  );
}
