import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { api, ApiError, fieldErrorOf, type FieldError } from '../../api/client';
import { type JobInfo, useJobRunner } from '../../api/jobs';
import { Button, buttonClass, Checkbox, Field, Input, Notice, SidePanel, Select } from '../../components/ui';
import { RestartButton } from '../../components/layout/RestartButton';
import { tr } from '../../i18n';
import { fmtNumber } from '../../lib/format';
import { MODULE_COUNTS, MODULE_GROUPS, type GroupId } from './module-groups';
import { ModuleTotals, type BothTotals } from './ModuleTotals';

interface Tally { fresh: number; same: number; different: number }
interface Choices { groups: GroupId[]; keep: 'mine' | 'file'; agents: Record<string, number> }
interface Preview {
  module: { id: string; name: string; version: string; description: string; files: number };
  installed: { version: string; on: boolean } | null;
  sameProgram: boolean;
  older: boolean;
  present: GroupId[];
  choices: Choices;
  agents: Array<{ key: string; name: string | null; email: string | null; plans: number; rows: number; accounts?: number }>;
  users: Array<{ id: number; name: string; email: string | null }>;
  outcome: {
    groups: Partial<Record<GroupId, Record<string, Tally>>>;
    left: Array<{ why: string; n: number; names: string[] }>;
    portals: Array<{ name: string; here: string | null }>;
  };
  totals: BothTotals;
  check: string;
}

/** Che cosa resta fuori, o va riguardato dopo. */
const LEFT: Record<string, string> = {
  agencies: tr('Agenzie che qui non ci sono: le loro regole, zone e abbinamenti non entrano'),
  agencyTaken: tr('Agenzie già abbinate qui a un altro portale: restano com\'è'),
  ownSuppliers: tr('Fornitori che qui hai inserito tu, o che sono di un altro modulo: restano com\'è'),
  removedSuppliers: tr('Fornitori che qui sono stati eliminati: non tornano'),
  fileType: tr('Documenti di un tipo che Wattly non accetta: non entrano'),
  otherPortal: tr('Documenti che qui sono già di un altro portale: non entrano'),
  otherModule: tr('Portali che qui sono di un altro modulo: i loro dati non entrano'),
  agents: tr('Voci di agenti che hai scelto di non importare'),
  site: tr('La password del portale non entra: qui l\'indirizzo è un altro, o manca. Dovrai scriverla tu'),
  passwords: tr('Cambia l\'indirizzo del portale: le password salvate dai colleghi si tolgono e vanno riscritte'),
  unlinked: tr('Righe di cui qui non si riconosce con certezza la pratica: restano senza pratica')
};
const LOCAL = ['filePassword', 'agents', 'trust', 'older', 'password'];

function tallyText(t: Tally): string {
  return [t.fresh > 0 && tr('nuove {{n}}', { n: fmtNumber(t.fresh) }), t.same > 0 && tr('uguali {{n}}', { n: fmtNumber(t.same) }), t.different > 0 && tr('diverse {{n}}', { n: fmtNumber(t.different) })].filter(Boolean).join(' · ');
}
function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return <section className="space-y-2"><h3 className="text-sm font-semibold text-slate-900">{n}. {title}</h3>{children}</section>;
}

/** Importazione di un modulo da un file di «Esporta»: file, riepilogo con le scelte, conferma. Solo per il ruolo Amministratore: lo stesso controllo è sul server. */
export function ModuleImport({ job, onClose, onDone }: { /** Controllo o importazione già avviati, da riprendere */ job?: JobInfo; onClose: () => void; onDone: () => void }) {
  const jobs = useJobRunner();
  const [code, setCode] = useState('');
  const [locked, setLocked] = useState(false);
  const [data, setData] = useState<Preview | null>(null);
  const [done, setDone] = useState<Preview | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState<FieldError | null>(null);
  const [f, setF] = useState({ filePassword: '', password: '', trust: false, older: false });
  const errOf = (k: string) => err?.field === k && err.text;

  /** Chiudere il pannello ferma il caricamento e il controllo e toglie subito il file dal server; cambiare pagina invece li lascia finire. */
  const running = useRef<AbortController | null>(null);
  const open = useRef('');
  const drop = useCallback(() => {
    running.current?.abort();
    if (open.current) void api('/api/modules/import/cancel', { method: 'POST', body: JSON.stringify({ code: open.current }) }).catch(() => { /* scade da solo */ });
    open.current = '';
  }, []);
  const working = useRef('');
  working.current = busy;
  useEffect(() => () => { if (!working.current) drop(); }, [drop]);
  /** Dalla conferma in poi il modulo si importa comunque. */
  const confirming = useRef(false);
  const close = () => { if (!confirming.current) { jobs.stop(); drop(); } onClose(); };
  const send = <T,>(step: string, body: object) => {
    const options = { method: 'POST', body: JSON.stringify(body) };
    return step === 'preview' ? api<T>(`/api/modules/import/${step}`, options) : jobs.run<T>(`/api/modules/import/${step}`, options);
  };

  /** Il server ha buttato il file (rovinato, o scaduto): si ricomincia dalla scelta. */
  const fail = (e: unknown, keep: boolean) => {
    if ((e as Error).name === 'AbortError') return;
    if (!keep || (e instanceof ApiError && e.status === 410)) { open.current = ''; setCode(''); setData(null); setLocked(false); }
    setErr(fieldErrorOf(e));
  };

  const unlock = async (id: string, filePassword: string) => {
    setErr(null); setBusy(tr('Controllo il file…'));
    try { setData(await send<Preview>('open', { code: id, filePassword })); } catch (e) { fail(e, fieldErrorOf(e).field === 'filePassword'); } finally { setBusy(''); }
  };
  const pick = async (file: File | undefined) => {
    if (!file) return;
    drop();
    setErr(null); setData(null); setCode(''); setLocked(false); setF({ filePassword: '', password: '', trust: false, older: false });
    setBusy(tr('Carico il file…'));
    try {
      running.current = new AbortController();
      const r = await api<{ code: string; locked: boolean }>('/api/modules/import', { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' }, signal: running.current.signal });
      open.current = r.code;
      setCode(r.code); setLocked(r.locked);
      if (!r.locked) await unlock(r.code, '');
    } catch (e) { fail(e, false); } finally { setBusy(''); }
  };

  /** Ogni scelta rifà il conto sul server: le quantità e i totali mostrati sono quelli che si avranno. */
  const choose = async (change: Partial<Choices>) => {
    if (!data) return;
    const choices = { ...data.choices, ...change };
    setErr(null); setBusy(tr('Aggiorno il riepilogo…'));
    try { setData(await send<Preview>('preview', { code, choices })); } catch (e) { fail(e, true); } finally { setBusy(''); }
  };

  const confirm = async () => {
    if (!data) return;
    setErr(null); setBusy(tr('Importo…'));
    confirming.current = true;
    try {
      const r = await send<Preview>('confirm', { code, choices: data.choices, check: data.check, trust: f.trust, older: f.older, password: f.password });
      open.current = '';
      setDone(r); onDone();
    } catch (e) {
      confirming.current = false;
      fail(e, true);
      if (e instanceof ApiError && e.data.code === 'RIEPILOGO_CAMBIATO') await send<Preview>('preview', { code, choices: data.choices }).then(setData).catch(() => { /* resta l'avviso */ });
    } finally { setBusy(''); }
  };
  // Ripreso dall'elenco dei lavori: si aspetta l'esito, o lo si mostra se c'è già
  useEffect(() => {
    if (!job) return;
    const id = job.resume?.code ?? '';
    open.current = id;
    setCode(id);
    const importing = job.kind === 'module-import';
    confirming.current = importing;
    setBusy(importing ? tr('Importo…') : tr('Controllo il file…'));
    jobs.follow<Preview>(job.id).then((r) => {
      if (importing) { open.current = ''; setDone(r); onDone(); } else setData(r);
    }).catch((e) => {
      confirming.current = false;
      const again = fieldErrorOf(e).field === 'filePassword';
      setLocked(again);
      fail(e, again);
    }).finally(() => setBusy(''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id]);
  const submit = (e: React.FormEvent) => { e.preventDefault(); void (data ? confirm() : unlock(code, f.filePassword)); };

  const different = data ? Object.values(data.outcome.groups).some((g) => Object.values(g).some((t) => t.different > 0)) : false;
  const picked = data?.agents.filter((a) => (a.plans > 0 && data.choices.groups.includes('impostazioni')) || (a.rows > 0 && data.choices.groups.includes('pratiche')) || ((a.accounts ?? 0) > 0 && data.choices.groups.includes('accesso'))) ?? [];
  let n = 1;

  return (
    <SidePanel
      open
      width="max-w-2xl"
      title={tr('Importa modulo')}
      subtitle={(done ?? data)?.module.name}
      onClose={close}
      footer={done ? <><Button onClick={close}>{tr('Chiudi')}</Button><RestartButton /></> : (
        <>
          <Button onClick={close}>{tr('Annulla')}</Button>
          {(data || locked) && <Button type="submit" form="module-import-form" variant="primary" loading={Boolean(busy)}>{busy || (data ? tr('Importa') : tr('Apri il file'))}</Button>}
        </>
      )}
    >
      {done ? <ImportDone data={done} /> : (
        <form id="module-import-form" onSubmit={submit} className="space-y-5 text-xs">
          <Notice tone="warning">{tr('Un modulo è un programma: gira su questo PC e può leggere e cambiare tutti i dati di Wattly, anche le password dei portali. Wattly controlla che il file sia intatto, non chi l\'ha scritto: importalo solo se ti fidi di chi te l\'ha dato.')}</Notice>
          <Step n={n++} title={tr('File')}>
            <label className={buttonClass('secondary', 'md', busy ? 'opacity-50' : 'has-[:focus-visible]:ring-2')}>
              <Upload className="w-4 h-4" aria-hidden="true" />{code ? tr('Scegli un altro file') : tr('Scegli il file .wattly-modulo')}
              <input type="file" accept=".wattly-modulo" className="sr-only" disabled={Boolean(busy)} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {locked && !data && (
              <Field label={tr('Password del file')} hint={tr('Quella scelta da chi ha esportato il modulo')} error={errOf('filePassword')}>
                <Input type="password" autoComplete="off" required value={f.filePassword} onChange={(e) => setF({ ...f, filePassword: e.target.value })} />
              </Field>
            )}
            {busy && !data && <p role="status" className="text-muted">{busy}</p>}
          </Step>

          {data && <>
            <Step n={n++} title={tr('Riepilogo')}>
              <p className="text-slate-700 wrap-anywhere">
                <span className="font-semibold text-slate-900">{data.module.name}</span> · {tr('versione {{version}}', { version: data.module.version })}
                {' · '}{!data.installed ? tr('qui non c\'è ancora') : data.sameProgram ? tr('qui c\'è già, uguale') : tr('qui c\'è la versione {{version}}', { version: data.installed.version })}
              </p>
              {data.module.description && <p className="text-slate-700 wrap-anywhere">{data.module.description}</p>}
              <fieldset disabled={Boolean(busy)} className="space-y-3">
                <legend className="sr-only">{tr('Che cosa importare')}</legend>
                <Checkbox checked disabled className="items-start">
                  <span className="min-w-0"><span className="font-semibold text-slate-900">{tr('Programma del modulo')}</span><span className="block text-muted">{tr('File: {{n}}', { n: fmtNumber(data.module.files) })}</span></span>
                </Checkbox>
                {data.present.map((g) => (
                  <div key={g} data-group={g}>
                    <Checkbox className="items-start" checked={data.choices.groups.includes(g)}
                      onChange={(e) => void choose({ groups: e.target.checked ? [...data.choices.groups, g] : data.choices.groups.filter((x) => x !== g) })}>
                      <span className="min-w-0">
                        <span className="font-semibold text-slate-900">{MODULE_GROUPS[g]}</span>
                        {Object.entries(data.outcome.groups[g] ?? {}).map(([part, t]) => <span key={part} className="block text-slate-700">{MODULE_COUNTS[part]}: {tallyText(t)}</span>)}
                      </span>
                    </Checkbox>
                  </div>
                ))}
              </fieldset>
              {data.outcome.portals.map((p) => <p key={p.name} className="text-slate-700 wrap-anywhere">{p.here ? tr('Il portale «{{name}}» del file corrisponde qui a «{{here}}».', { name: p.name, here: p.here }) : tr('Il portale «{{name}}» qui non c\'è: si aggiunge.', { name: p.name })}</p>)}
              <LeftList left={data.outcome.left} />
            </Step>

            {different && (
              <Step n={n++} title={tr('Differenze')}>
                <fieldset disabled={Boolean(busy)} className="space-y-1.5">
                  <legend className="text-slate-700 mb-1">{tr('Per le voci che qui ci sono già ma sono diverse:')}</legend>
                  {([['mine', tr('Tieni i miei')], ['file', tr('Usa quelli del file')]] as const).map(([keep, label]) => (
                    <label key={keep} className="flex items-center gap-2 min-h-6 cursor-pointer">
                      <input type="radio" name="keep" className="accent-brand" checked={data.choices.keep === keep} onChange={() => void choose({ keep })} />{label}
                    </label>
                  ))}
                </fieldset>
              </Step>
            )}

            {picked.length > 0 && (
              <Step n={n++} title={tr('A chi vanno')}>
                <p className="text-slate-700">{tr('Righe e piani sono di un agente: scegli chi è qui.')}</p>
                {picked.map((a) => (
                  <Field key={a.key} label={[a.name, a.email].filter(Boolean).join(' · ') || tr('Agente senza nome')} hint={[a.rows > 0 && tr('Righe: {{n}}', { n: fmtNumber(a.rows) }), a.plans > 0 && tr('Voci dei piani: {{n}}', { n: fmtNumber(a.plans) }), (a.accounts ?? 0) > 0 && tr('Accessi: {{n}}', { n: fmtNumber(a.accounts!) })].filter(Boolean).join(' · ')}>
                    <Select disabled={Boolean(busy)} value={data.choices.agents[a.key] ?? ''} onChange={(e) => {
                      const agents = Object.fromEntries(Object.entries(data.choices.agents).filter(([k]) => k !== a.key));
                      void choose({ agents: e.target.value ? { ...agents, [a.key]: Number(e.target.value) } : agents });
                    }}>
                      <option value="">{tr('Non importare')}</option>
                      {data.users.map((u) => <option key={u.id} value={u.id}>{[u.name, u.email].filter(Boolean).join(' · ')}</option>)}
                    </Select>
                  </Field>
                ))}
                {errOf('agents') && <p role="alert" className="text-rose-700 font-medium">{errOf('agents')}</p>}
              </Step>
            )}

            <Step n={n++} title={tr('Conferma')}>
              <ModuleTotals totals={data.totals} />
              <p className="text-slate-700">{tr('Prima di scrivere Wattly fa una copia di sicurezza: se non riesce, non importa niente.')} {!data.installed && tr('Il modulo resta spento: lo accendi tu dalla pagina Moduli.')}</p>
              {data.older && (
                <div>
                  <Checkbox className="items-start" checked={f.older} onChange={(e) => setF({ ...f, older: e.target.checked })}>{tr('Il file ha la versione {{version}}, più vecchia della {{here}} installata: la voglio lo stesso', { version: data.module.version, here: data.installed!.version })}</Checkbox>
                  {errOf('older') && <p role="alert" className="mt-1 text-rose-700 font-medium">{errOf('older')}</p>}
                </div>
              )}
              {data.installed?.on && (
                <div>
                  <Checkbox className="items-start" checked={f.trust} onChange={(e) => setF({ ...f, trust: e.target.checked })}>{tr('Il modulo è acceso, e il programma del file girerà dal prossimo avvio: mi fido di chi me l\'ha dato')}</Checkbox>
                  {errOf('trust') && <p role="alert" className="mt-1 text-rose-700 font-medium">{errOf('trust')}</p>}
                </div>
              )}
              <Field label={tr('La tua password di Wattly')} error={errOf('password')}>
                <Input type="password" autoComplete="current-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
              </Field>
            </Step>
          </>}
          {err && !(LOCAL.includes(err.field) && (data || err.field === 'filePassword')) && <div role="alert" className="text-rose-700 font-medium">{err.text}</div>}
        </form>
      )}
    </SidePanel>
  );
}

function LeftList({ left }: { left: Preview['outcome']['left'] }) {
  if (!left.length) return null;
  return (
    <ul className="list-disc pl-4 space-y-1 text-amber-800 wrap-anywhere">
      {left.map((x) => <li key={x.why}>{LEFT[x.why] ?? x.why}: {x.names.length ? x.names.join(', ') : fmtNumber(x.n)}</li>)}
    </ul>
  );
}

function ImportDone({ data }: { data: Preview }) {
  const kept = data.choices.keep === 'mine';
  const groups = data.choices.groups.filter((g) => data.outcome.groups[g]);
  return (
    <div className="space-y-4 text-xs">
      <Notice tone="success" role="status" title={tr('Modulo «{{name}}» importato.', { name: data.module.name })}>
        {data.installed?.on ? tr('Riavvia Wattly per usare la versione del file.') : tr('Il modulo è spento: accendilo dalla pagina Moduli, poi riavvia Wattly.')}
      </Notice>
      <ul className="space-y-2">
        {groups.map((g) => (
          <li key={g}><span className="font-semibold text-slate-900">{MODULE_GROUPS[g]}</span>
            {Object.entries(data.outcome.groups[g]!).map(([part, t]) => <span key={part} className="block text-slate-700">{MODULE_COUNTS[part]}: {tallyText(t)}</span>)}
          </li>
        ))}
      </ul>
      {groups.some((g) => Object.values(data.outcome.groups[g]!).some((t) => t.different > 0)) && <p className="text-slate-700">{kept ? tr('Le voci diverse sono rimaste le tue.') : tr('Le voci diverse ora sono quelle del file.')}</p>}
      <LeftList left={data.outcome.left} />
    </div>
  );
}
