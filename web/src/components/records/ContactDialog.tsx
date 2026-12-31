import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { channelHref, clientMessage, needsConsentWarning, type Channel, type MessageKind } from '@shared/contact';
import { api, fieldErrorOf, type FieldError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { copyText } from '../../lib/clipboard';
import { fmtDate } from '../../lib/format';
import { categoryLabel } from '../files/Attachments';
import { useConfirm } from '../ui/ConfirmDialog';
import { CHANNEL_NAME, channelMissing, ContactContext, type ContactTarget, type PendingCall } from './ContactLinks';
import { Button, buttonClass, Checkbox, choiceClass, Field, Input, LoadError, Notice, PageSkeleton, SearchInput, Select, SidePanel, Textarea, usePanelClose, useToast } from '../ui';
import { useDownload } from '../files/useDownload';
import { OUTCOMES, type ClientCallback } from './ContactOutcome';
import { SourceLink } from './SourceLink';
import { tr } from '../../i18n';
import { localDay } from '@shared/local-day';

type Row = Record<string, any>;
interface ClientData { client: Row; contracts: Row[]; supplyPoints: Row[]; media: Row[] }
interface FileChoice { key: string; name: string; url: string }

const KINDS: Array<{ key: MessageKind; label: string }> = [
  { key: 'proposta', label: tr('Proposta') }, { key: 'scadenza', label: tr('Memo scadenza') },
  { key: 'documenti', label: tr('Documenti mancanti') }, { key: 'libero', label: tr('Testo libero') }
];

/** File da allegare a mano: allegati del cliente e documenti di CTE e modulistica. */
function FilePicker({ media, chosen, toggle }: { media: Row[]; chosen: FileChoice[]; toggle: (f: FileChoice) => void }) {
  const [docs, setDocs] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const search = q.trim().toLowerCase();
  const load = useCallback(() => {
    setError('');
    api<{ items: Row[] }>('/api/modulistica', { headers: { 'X-Wattly-Scope': 'all' } }).then((r) => setDocs(r.items.filter((d) => d.isLocal))).catch((e) => setError((e as Error).message));
  }, []);
  const found = search && docs ? docs.filter((d) => `${d.supplierLabel} ${d.fileName}`.toLowerCase().includes(search)).slice(0, 8) : [];
  const files = [
    ...media.map((m): FileChoice & { detail: string } => ({ key: `m${m.id}`, name: m.originalName, url: `/api/media/${m.id}/download`, detail: categoryLabel(m.category) })),
    ...found.map((d) => ({ key: `d${d.id}`, name: d.fileName, url: `/api/modulistica/${d.id}/download`, detail: d.supplierLabel }))
  ];
  // I file scelti restano in elenco anche cambiando ricerca
  const shown = [...files, ...chosen.filter((c) => !files.some((f) => f.key === c.key)).map((c) => ({ ...c, detail: '' }))];
  return (
    <fieldset className="space-y-2">
      <legend className="font-medium text-slate-700">{tr('File da allegare')}</legend>
      <SearchInput label={tr('Cerca tra CTE e moduli')} placeholder={tr('Cerca tra CTE e moduli')} value={q} onChange={(e) => { setQ(e.target.value); if (!docs) load(); }} />
      {error && <LoadError message={error} onRetry={load} />}
      {shown.length > 0 && (
        <ul className="max-h-44 overflow-y-auto divide-y divide-line rounded-md border border-line">
          {shown.map((f) => (
            <li key={f.key} className="px-2 py-1.5">
              <Checkbox checked={chosen.some((c) => c.key === f.key)} onChange={() => toggle({ key: f.key, name: f.name, url: f.url })}>
                <span className="break-all">{f.name}{f.detail && <span className="text-muted"> · {f.detail}</span>}</span>
              </Checkbox>
            </li>
          ))}
        </ul>
      )}
      {search && docs && found.length === 0 && <p className="text-muted">{tr('Nessun documento con questa ricerca.')}</p>}
    </fieldset>
  );
}

/** Pratiche che si possono indicare: non quelle già finite. */
const OVER = ['KO', 'CHIUSO', 'SUPERATO'];

/** Dopo aver aperto il canale: il contatto si registra in cronologia solo se l'utente lo vuole. L'esito è obbligatorio dopo una telefonata, non dopo un messaggio appena scritto. */
function LogStep({ target, channel, about, files, onEdited, onSkip, onClose }: { target: ContactTarget; channel: Channel | 'call'; about: string; files: string[]; onEdited: (edited: boolean) => void; onSkip: () => void; onClose: () => void }) {
  const toast = useToast();
  const call = channel === 'call';
  const today = localDay();
  const [form, setForm] = useState({ note: '', outcome: '', callbackDate: '' });
  const [contractId, setContractId] = useState(target.contractId ? String(target.contractId) : '');
  const [data, setData] = useState<(ClientData & { callbacks: ClientCallback[] }) | null>(null);
  const [finish, setFinish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<FieldError | null>(null);
  const planned = data?.callbacks.find((c) => !c.doneAt);
  useEffect(() => {
    // Senza questi dati il contatto si registra lo stesso: restano fuori la fornitura e il richiamo già aperto
    api<ClientData & { callbacks: ClientCallback[] }>(`/api/clients/${target.clientId}`).then((d) => {
      setData(d);
      setFinish(d.callbacks.some((c) => !c.doneAt && c.dueDate <= localDay()));
    }).catch(() => {});
  }, [target.clientId]);
  // Detto mentre si scrive, non dopo: un Esc subito dopo l'ultima lettera deve già chiedere
  const write = (change: Partial<typeof form>) => {
    const next = { ...form, ...change };
    setForm(next);
    onEdited(Object.values(next).some((v) => v.trim() !== ''));
  };
  useEffect(() => () => onEdited(false), [onEdited]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (call && !form.outcome) { setErr({ field: 'outcome', text: tr('Scegli com\'è andata la telefonata.') }); return; }
    setBusy(true); setErr(null);
    try {
      const title = call ? tr('Telefonata') : `${CHANNEL_NAME[channel]}: ${about}`;
      const description = [form.note.trim(), files.length > 0 && tr('File: {{files}}', { files: files.join(', ') })].filter(Boolean).join('\n');
      await api(`/api/clients/${target.clientId}/contacts`, {
        method: 'POST',
        body: JSON.stringify({ title, description, outcome: form.outcome, contractId, callbackDate: form.callbackDate, finishCallbackId: finish && !form.callbackDate ? planned?.id : undefined })
      });
      toast.success(tr('Contatto registrato in cronologia.'));
      target.onLogged?.();
      onClose();
    } catch (ex) {
      setErr(fieldErrorOf(ex));
      toast.error(tr('Contatto non registrato: {{message}}', { message: (ex as Error).message }));
      setBusy(false);
    }
  };
  const errOf = (field: string) => err?.field === field && err.text;
  const contracts = (data?.contracts ?? []).filter((c) => !OVER.includes(c.status) || String(c.id) === contractId);
  const codeOf = (c: Row) => data?.supplyPoints.find((sp) => sp.id === c.supplyPointId)?.code;
  return (
    <form onSubmit={save} className="space-y-4">
      {files.length > 0 && <Notice tone="info">{tr('I file scelti sono tra i download: allegali a mano nel messaggio e poi invia.')}</Notice>}
      <p className="text-sm text-slate-900">{tr('Vuoi registrare il contatto in cronologia?')}</p>
      <Field label={call ? tr('Esito *') : tr('Esito (facoltativo)')} error={errOf('outcome')}>
        <div className="flex flex-wrap gap-2">
          {OUTCOMES.map(({ code, label }) => (
            <button key={code} type="button" aria-pressed={form.outcome === code} onClick={() => write({ outcome: form.outcome === code ? '' : code })} className={choiceClass(form.outcome === code)}>{label}</button>
          ))}
        </div>
      </Field>
      <Field label={tr('Nota (facoltativa)')}><Textarea rows={3} value={form.note} onChange={(e) => write({ note: e.target.value })} placeholder={tr('Es. Vuole un preventivo anche per il gas')} /></Field>
      {contracts.length > 0 && (
        <Field label={tr('Fornitura (facoltativa)')}>
          <Select value={contractId} onChange={(e) => setContractId(e.target.value)}>
            <option value="">{tr('Nessuna in particolare')}</option>
            {contracts.map((c) => <option key={c.id} value={String(c.id)}>{[`${tr(c.commodity)} ${c.supplierName}`, codeOf(c), c.expiryDate && tr('scade il {{date}}', { date: fmtDate(c.expiryDate) })].filter(Boolean).join(' · ')}</option>)}
          </Select>
        </Field>
      )}
      <Field label={tr('Richiamare il (facoltativo)')} error={errOf('callbackDate')}
        hint={form.callbackDate && planned ? tr('Sostituisce il richiamo del {{date}}.', { date: fmtDate(planned.dueDate) }) : tr('Fino a quel giorno il cliente non compare tra quelli da ricontattare in Oggi; una fornitura che scade prima torna dal giorno della scadenza.')}>
        <Input type="date" min={today} value={form.callbackDate} onChange={(e) => write({ callbackDate: e.target.value })} />
      </Field>
      {planned && !form.callbackDate && (
        <Checkbox checked={finish} onChange={(e) => setFinish(e.target.checked)}>{tr('Segna come fatto il richiamo del {{date}}', { date: fmtDate(planned.dueDate) })}</Checkbox>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onSkip}>{tr('Non registrare')}</Button>
        <Button type="submit" variant="primary" loading={busy}>{tr('Registra in cronologia')}</Button>
      </div>
    </form>
  );
}

/** Avviso, non blocco, prima di una proposta a un consumatore senza consenso marketing. `children`: il link per proseguire. */
function ConsentWarning({ call, onBack, children }: { call?: boolean; onBack: () => void; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <Notice tone="warning" role="alert" title={tr('Questo cliente non ha il consenso marketing.')}>
        <p className="mt-1">{tr('La legge vieta di proporre a un consumatore contratti di luce e gas per telefono o con messaggi, salvo che lo abbia chiesto dal tuo sito o dalla tua app, o che sia già tuo cliente di luce e gas e abbia dato un consenso specifico a ricevere proposte. Un contratto nato da un contatto vietato è nullo.')} <SourceLink entry="contatti-telefonici" newTab /></p>
        {call && <p className="mt-1">{tr('Il divieto riguarda le proposte commerciali: per una telefonata di servizio puoi continuare.')}</p>}
      </Notice>
      <div className="flex flex-wrap justify-end gap-2">
        <Button autoFocus onClick={onBack}>{tr('Torna indietro')}</Button>
        {children}
      </div>
    </div>
  );
}

interface Draft { subject: string; text: string }
/** Testo che chiudendo andrebbe perso: diverso da quello proposto e da quello copiato con «Copia testo». */
const isUnsent = (now: Draft, proposed: Draft, copied: Draft | null) => {
  const same = (other: Draft) => now.subject === other.subject && now.text === other.text;
  return !same(proposed) && !(copied && same(copied));
};

function WriteStep({ target, channel, setChannel, onEdited, onOpened }: { target: ContactTarget; channel: Channel; setChannel: (c: Channel) => void; onEdited: (edited: boolean) => void; onOpened: (about: string, files: string[]) => void }) {
  const { user, org } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const download = useDownload();
  const [data, setData] = useState<ClientData | null>(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<MessageKind>('proposta');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [files, setFiles] = useState<FileChoice[]>([]);
  /** Canale e testo per cui è aperto l'avviso sul consenso: cambiandoli si richiude */
  const [asked, setAsked] = useState('');
  /** Messaggio proposto: se è diverso l'utente lo ha riscritto, e non va perso senza chiederlo */
  const [proposed, setProposed] = useState({ subject: '', text: '' });
  const edited = subject !== proposed.subject || text !== proposed.text;
  /** Messaggio copiato con «Copia testo»: vale come inviato, finché non lo si cambia ancora */
  const [copied, setCopied] = useState<{ subject: string; text: string } | null>(null);
  // Detto mentre si scrive, non dopo: un Esc subito dopo l'ultima lettera deve già chiedere
  const write = (next: Draft) => { setSubject(next.subject); setText(next.text); onEdited(isUnsent(next, proposed, copied)); };
  /** Ciò che c'è nei campi quando finisce la copia, che non è immediata */
  const latest = useRef({ subject, text, proposed });
  latest.current = { subject, text, proposed };
  useEffect(() => () => onEdited(false), [onEdited]);

  const start = useCallback((k: MessageKind, d: ClientData) => {
    const m = clientMessage(k, { ...d, agent: user?.fullName, org: org.ownName, today: localDay() });
    setKind(k); setSubject(m.subject); setText(m.text); setProposed({ subject: m.subject, text: m.text });
    onEdited(false);
  }, [user?.fullName, org.ownName, onEdited]);
  const load = useCallback(() => {
    setError('');
    api<ClientData>(`/api/clients/${target.clientId}`).then((d) => { setData(d); start('proposta', d); }).catch((e) => setError((e as Error).message));
  }, [target.clientId, start]);
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps -- una volta all'apertura: ricaricare cancellerebbe il testo scritto

  const to = useMemo(() => (data ? { phone: data.client.cellulare || data.client.rappCellulare, email: data.client.email || data.client.emailAmm } : target), [data, target]);
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <PageSkeleton />;
  const choose = async (k: MessageKind) => {
    if (edited && !(await confirm({ title: tr('Sostituire il messaggio?'), message: tr('Il testo che hai modificato viene sostituito da quello di partenza scelto.'), confirmLabel: tr('Sostituisci'), danger: true }))) return;
    start(k, data);
  };
  const href = channelHref(channel, to, text, subject);
  const warn = needsConsentWarning(data.client, channel, kind);
  const asking = warn && asked === `${channel} ${kind}`;

  const opened = () => {
    // Dopo il clic: il link deve restare in pagina finché il browser non lo ha seguito
    setTimeout(() => {
      void (async () => {
        for (const f of files) await download(f.url, f.name);
      })();
      onOpened(KINDS.find((k) => k.key === kind)!.label, files.map((f) => f.name));
    }, 0);
  };
  const copy = async () => {
    if (await copyText(text)) {
      const done = { subject, text };
      setCopied(done);
      onEdited(isUnsent(latest.current, latest.current.proposed, done));
      toast.success(tr('Testo copiato.'));
    } else toast.error(tr('Copia non riuscita: il browser non lo consente.'));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label={tr('Canale')}>
        {(['whatsapp', 'telegram', 'mail'] as const).map((c) => (
          <button key={c} type="button" aria-pressed={channel === c} disabled={Boolean(channelMissing(c, to))} title={channelMissing(c, to) || undefined} onClick={() => setChannel(c)} className={`${choiceClass(channel === c)} disabled:cursor-not-allowed disabled:opacity-60`}>{CHANNEL_NAME[c]}</button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={tr('Testo di partenza')}>
        {KINDS.map((k) => <button key={k.key} type="button" aria-pressed={kind === k.key} onClick={() => void choose(k.key)} className={choiceClass(kind === k.key)}>{k.label}</button>)}
      </div>
      {channel === 'mail' && <Field label={tr('Oggetto')}><Input value={subject} onChange={(e) => write({ subject: e.target.value, text })} /></Field>}
      <Field label={tr('Testo del messaggio')}><Textarea rows={11} value={text} onChange={(e) => write({ subject, text: e.target.value })} /></Field>
      <FilePicker media={data.media} chosen={files} toggle={(f) => setFiles((p) => (p.some((x) => x.key === f.key) ? p.filter((x) => x.key !== f.key) : [...p, f]))} />
      <p className="text-muted">
        {files.length > 0
          ? tr('Il messaggio si apre con il testo; i file si scaricano e vanno allegati a mano. Wattly non invia nulla da solo.')
          : tr('Il messaggio si apre con il testo già scritto: lo invii tu. Wattly non invia nulla da solo.')}
        {channel === 'telegram' && ` ${tr('Telegram apre la chat solo se il cliente si fa trovare con il numero; se il testo non compare, usa «Copia testo».')}`}
      </p>
      {asking && href ? (
        <ConsentWarning onBack={() => setAsked('')}>
          <a href={href} onClick={opened} target="_blank" rel="noreferrer" className={buttonClass('primary')}><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Continua e apri {{canale}}', { canale: CHANNEL_NAME[channel] })}</a>
        </ConsentWarning>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => void copy()} icon={<Copy className="w-3.5 h-3.5" />}>{tr('Copia testo')}</Button>
          {!href ? <Notice tone="warning">{channelMissing(channel, to)}</Notice>
            : warn ? <Button variant="primary" onClick={() => setAsked(`${channel} ${kind}`)} icon={<ExternalLink className="w-3.5 h-3.5" />}>{tr('Apri {{canale}}', { canale: CHANNEL_NAME[channel] })}</Button>
              : <a href={href} onClick={opened} {...(channel === 'mail' ? {} : { target: '_blank', rel: 'noreferrer' })} className={buttonClass('primary')}><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Apri {{canale}}', { canale: CHANNEL_NAME[channel] })}</a>}
        </div>
      )}
    </div>
  );
}

/** Finestra unica per tutta l'app: la aprono i tasti di `ContactBar`. */
export function ContactDialogProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ target: ContactTarget; channel: Channel | 'call'; pending?: PendingCall; done?: { about: string; files: string[] } } | null>(null);
  const open = useCallback((target: ContactTarget, channel: Channel | 'call', pending?: PendingCall) => {
    // Il link della telefonata deve partire prima che la finestra copra la pagina
    setTimeout(() => setState({ target, channel, pending, done: channel === 'call' && !pending ? { about: '', files: [] } : undefined }), 0);
  }, []);
  const close = () => setState(null);
  const [edited, setEdited] = useState(false);
  const askClose = usePanelClose(edited, close);
  /** Telefonata confermata dopo l'avviso: poi tutto come senza avviso. Anche qui il link deve partire prima. */
  const called = () => setTimeout(() => setState((s) => (s?.pending?.log ? { ...s, pending: undefined, done: { about: '', files: [] } } : null)), 0);
  return (
    <ContactContext.Provider value={open}>
      {children}
      {state && (
        <SidePanel open title={state.channel === 'call' ? tr('Telefonata') : tr('Scrivi al cliente')} subtitle={state.target.name} onClose={askClose} width="max-w-lg">
          {state.pending
            ? (
              <ConsentWarning call onBack={close}>
                <a href={state.pending.href} onClick={called} className={buttonClass('primary')}>{tr('Continua e chiama')}</a>
              </ConsentWarning>
            )
            : state.done || state.channel === 'call'
            ? <LogStep target={state.target} channel={state.channel} about={state.done?.about || ''} files={state.done?.files || []} onEdited={setEdited} onSkip={askClose} onClose={close} />
            : <WriteStep target={state.target} channel={state.channel} setChannel={(channel) => setState({ ...state, channel })} onEdited={setEdited} onOpened={(about, files) => setState((s) => (s ? { ...s, done: { about, files } } : s))} />}
        </SidePanel>
      )}
    </ContactContext.Provider>
  );
}
