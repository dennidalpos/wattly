import React, { useEffect, useRef, useState } from 'react';
import { api, apiDownloadBlob, fieldErrorOf, type FieldError } from '../../api/client';
import { Button, Checkbox, Field, Input, LoadError, Notice, SidePanel, Skeleton, useToast } from '../../components/ui';
import { tr } from '../../i18n';
import { fmtNumber } from '../../lib/format';

type GroupId = 'regole' | 'documenti' | 'impostazioni' | 'pratiche' | 'accesso';
interface Group { id: GroupId; counts: Record<string, number>; bytes: number; missing: number; unreadable: number }
interface Choices { module: { id: string; name: string; version: string }; program: { files: number; bytes: number }; groups: Group[] }

const TEXTS: Record<GroupId, { label: string; what: string }> = {
  regole: { label: tr('Regole e fornitori'), what: tr('I fornitori del modulo con le regole, anche quelle cambiate a mano, le regole per agenzia e le zone.') },
  documenti: { label: tr('CTE e documenti'), what: tr('I documenti dei suoi portali e dei suoi fornitori, con i file.') },
  impostazioni: { label: tr('Impostazioni e piani'), what: tr('I portali con indirizzo, orario e agenzie, e i piani provvigionali con i PDF.') },
  pratiche: { label: tr('Pratiche lette dal portale'), what: tr('Stati, importi, nomi e codici fiscali dei clienti di tutti gli agenti.') },
  accesso: { label: tr('Il mio accesso al portale'), what: tr('Il tuo nome utente e la tua password del portale, mai quelli dei colleghi.') }
};
const COUNTS: Record<string, string> = {
  suppliers: tr('Fornitori'), agencyRules: tr('Regole per agenzia'), zones: tr('Zone'), documents: tr('Documenti'), portals: tr('Portali'), plans: tr('Voci dei piani'), rows: tr('Righe'), accounts: tr('Accessi')
};
const START: GroupId[] = ['regole', 'documenti', 'impostazioni'];
const isEmpty = (g: Group) => Object.values(g.counts).every((n) => n === 0);
const about = (bytes: number) => (bytes < 1024 ** 2 ? tr('circa {{v}} KB', { v: fmtNumber(Math.max(1, bytes / 1024)) }) : tr('circa {{v}} MB', { v: fmtNumber(bytes / 1024 ** 2, 1) }));
const amounts = (g: Group) => [...Object.entries(g.counts).filter(([, n]) => n > 0).map(([k, n]) => `${COUNTS[k]}: ${fmtNumber(n)}`), about(g.bytes)].join(' · ');
const missingText = (n: number) => tr('File che non ci sono più sul disco, e che nel file esportato mancano: {{n}}.', { n });
const unreadableText = tr('La password salvata non si legge: nel file va solo il nome utente.');

/** Esportazione di un modulo in un file, con la scelta dei dati da metterci. Solo per il ruolo Amministratore: lo stesso controllo è sul server. */
export function ModuleExport({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const [data, setData] = useState<Choices | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [chosen, setChosen] = useState<GroupId[]>(START);
  const [f, setF] = useState({ filePassword: '', filePasswordAgain: '', password: '' });
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  /** Chiudere il pannello ferma l'esportazione, anche sul server. */
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => { running.current?.abort(); }, []);

  const url = `/api/modules/${encodeURIComponent(id)}/export`;
  const load = () => { setLoadErr(''); api<Choices>(url).then(setData).catch((e) => setLoadErr((e as Error).message)); };
  useEffect(load, [url]);

  const groups = (data?.groups ?? []).filter((g) => chosen.includes(g.id) && !isEmpty(g)).map((g) => g.id);
  const account = groups.includes('accesso');
  const errOf = (k: string) => err?.field === k && err.text;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null); setBusy(true);
    const stop = new AbortController();
    running.current = stop;
    try {
      const headers = await apiDownloadBlob(url, { method: 'POST', signal: stop.signal, body: JSON.stringify({ groups, ...f, password: account ? f.password : '' }) }, `${id}.wattly-modulo`);
      const { missing, unreadable } = JSON.parse(headers.get('X-Wattly-Export') || '{}') as { missing?: number; unreadable?: number };
      toast.success(tr('Modulo «{{name}}» esportato.', { name }));
      if (missing) toast.info(missingText(missing));
      if (unreadable) toast.info(unreadableText);
      onClose();
    } catch (e2) {
      if (!stop.signal.aborted) { setErr(fieldErrorOf(e2)); setBusy(false); }
    }
  };

  return (
    <SidePanel
      open
      width="max-w-lg"
      title={tr('Esporta modulo')}
      subtitle={name}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{tr('Annulla')}</Button>
          <Button type="submit" form="module-export-form" variant="primary" loading={busy} disabled={!data}>{busy ? tr('Preparo il file…') : tr('Esporta')}</Button>
        </>
      }
    >
      {loadErr ? <LoadError message={loadErr} onRetry={load} /> : !data ? <Skeleton className="h-40 w-full" /> : (
        <form id="module-export-form" onSubmit={save} className="space-y-4 text-xs">
          <fieldset disabled={busy} className="space-y-3">
            <legend className="font-semibold text-slate-600 mb-1">{tr('Che cosa mettere nel file')}</legend>
            <Checkbox checked disabled className="items-start">
              <span className="min-w-0"><span className="font-semibold text-slate-900">{tr('Programma del modulo')}</span>
                <span className="block text-muted">{tr('File: {{n}}', { n: fmtNumber(data.program.files) })} · {about(data.program.bytes)}</span></span>
            </Checkbox>
            {data.groups.map((g) => (
              <div key={g.id} data-group={g.id} className="space-y-1.5">
                <Checkbox className="items-start" disabled={isEmpty(g)} checked={groups.includes(g.id)}
                  onChange={(e) => setChosen(e.target.checked ? [...chosen, g.id] : chosen.filter((x) => x !== g.id))}>
                  <span className="min-w-0">
                    <span className={`font-semibold ${isEmpty(g) ? 'text-muted' : 'text-slate-900'}`}>{TEXTS[g.id].label}</span>
                    {!isEmpty(g) && <span className="block text-slate-700">{TEXTS[g.id].what}</span>}
                    <span className="block text-muted">{isEmpty(g) ? tr('Niente da esportare') : amounts(g)}</span>
                    {g.missing > 0 && <span className="block text-amber-800">{missingText(g.missing)}</span>}
                    {g.unreadable > 0 && <span className="block text-amber-800">{unreadableText}</span>}
                  </span>
                </Checkbox>
              </div>
            ))}
          </fieldset>
          {groups.includes('pratiche') && <Notice tone="warning">{tr('Il file conterrà dati personali dei clienti: mettici una password e dallo solo a chi può vederli.')}</Notice>}
          <fieldset disabled={busy} className="space-y-3">
            <legend className="font-semibold text-slate-600 mb-1">{account ? tr('Password del file') : tr('Password del file (facoltativa)')}</legend>
            <p className="text-slate-700">{tr('Senza password chi ha il file legge tutto ciò che contiene. Se la perdi il file non si apre più, e nessuno la può recuperare.')}</p>
            <Field label={tr('Password del file')} hint={tr('Almeno 10 caratteri')} error={errOf('filePassword')}>
              <Input type="password" autoComplete="new-password" required={account} value={f.filePassword} onChange={(e) => setF({ ...f, filePassword: e.target.value })} />
            </Field>
            <Field label={tr('Ripeti la password del file')} error={errOf('filePasswordAgain')}>
              <Input type="password" autoComplete="new-password" required={account} value={f.filePasswordAgain} onChange={(e) => setF({ ...f, filePasswordAgain: e.target.value })} />
            </Field>
            {account && (
              <Field label={tr('La tua password di Wattly')} hint={tr('Serve per esportare il tuo accesso al portale')} error={errOf('password')}>
                <Input type="password" autoComplete="current-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
              </Field>
            )}
          </fieldset>
          {err && !['filePassword', 'filePasswordAgain', 'password'].includes(err.field) && <div role="alert" className="text-rose-700 font-medium">{err.text}</div>}
        </form>
      )}
    </SidePanel>
  );
}
