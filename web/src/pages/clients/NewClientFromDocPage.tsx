import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Camera, FileUp, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { AddressSearch } from '../../components/address/AddressSearch';
import { DistributorSelect } from '../../components/records/DistributorSelect';
import { PdfInteractiveViewer } from '../../components/files/PdfInteractiveViewer';
import { ImageView } from '../../components/files/ImageView';
import { useSupportCapture } from '../../components/support/SupportCaptureContext';
import { api, ApiError, can } from '../../api/client';
import { dismissJob, useJobRunner, useResumedJob } from '../../api/jobs';
import { useAuth } from '../../context/AuthContext';
import { useAgentView } from '../../context/AgentViewContext';
import { missingClient, type MissingKey } from '@shared/missing-data';
import {
  cfMismatches, distributorFromPod, validateCAPForProv, validateCF, validateEmail,
  validateIBAN, validatePDR, validatePEC, validatePhone, validatePIVA, validatePOD,
  validateProv, validateRemi
} from '@shared/validators';
import { missingLabels, useConfirmMissing } from '../../components/records/useConfirmMissing';
import { fieldToneClass, ValidationBadge } from '../../components/records/ValidationBadge';
import { DocumentClassifyFields } from '../../components/files/ClassifyUploadModal';
import { Notice, Button, Field, fieldErrorClass, IconButton, Input, Select, useAllowLeave, useToast, useUnsavedChanges, CardHeader, PageHeader, cardClass } from '../../components/ui';
import { EXAMPLE } from '../../lib/examples';
import { CF_PARTS } from '../../lib/issues';
import { ID_DOC_CATEGORY_OF } from '../../components/files/Attachments';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { tr } from '../../i18n';

interface SpDraft {
  commodity: 'LUCE' | 'GAS';
  code: string;
  via: string;
  civico: string;
  cap: string;
  comune: string;
  provincia: string;
  fornitoreAttuale: string;
  distributore: string;
  mercatoAttuale: string;
  tipologiaCliente: string;
  potenzaImpegnataKw: string;
  consumoAnnuo: string;
  gasRemi: string;
  gasMatricola: string;
  gasClasseCalibro: string;
  tensione: string;
  fasi: string;
  opzioneTariffaria: string;
  codiceUso: string;
}

interface ReadProgress { ahead: number; page: number; pages: number }

interface AnalyzeResponse {
  isScan: boolean;
  message?: string;
  analysis: { docKind?: 'BOLLETTA' | 'CARTA_IDENTITA' | 'ALTRO'; ocr?: boolean; supplier: string | null; docDate: string | null; offerName: string | null; ceExpiry: string | null; holderName: string | null } | null;
  suggestion: {
    client: Record<string, string>;
    supplyPoints: Array<{ commodity: 'LUCE' | 'GAS'; code: string; fields: Record<string, string> }>;
    confidence: Record<string, number>;
  } | null;
  duplicates: Array<{ clientId: number | null; displayName: string; reason: string }>;
}

const EMPTY_CLIENT: Record<string, string> = {
  clientType: 'PRIVATE', cognome: '', nome: '', ragioneSociale: '', codiceFiscale: '', partitaIva: '', sesso: '', birthDate: '', birthPlace: '', birthProv: '',
  email: '', cellulare: '', pec: '', iban: '', residenzaVia: '', residenzaCiv: '', residenzaCap: '', residenzaComune: '', residenzaProv: ''
};

const emptySp = (commodity: 'LUCE' | 'GAS' = 'LUCE'): SpDraft => ({
  commodity, code: '', via: '', civico: '', cap: '', comune: '', provincia: '', fornitoreAttuale: '', distributore: '', mercatoAttuale: 'LIBERO',
  tipologiaCliente: '', potenzaImpegnataKw: '', consumoAnnuo: '', gasRemi: '', gasMatricola: '', gasClasseCalibro: '',
  tensione: '', fasi: '', opzioneTariffaria: '', codiceUso: ''
});

/** Vero se nell'utenza c'è almeno un dato, anche senza POD o PDR (il codice si può aggiungere dopo). */
const hasData = (s: SpDraft) => Object.entries(s).some(([k, v]) => !['commodity', 'mercatoAttuale'].includes(k) && v.trim());

/** Bolletta del gas se le forniture scritte sono solo del gas, altrimenti della luce. */
const billCategory = (typed: Array<{ commodity: string }>) => (typed.length && typed.every((s) => s.commodity === 'GAS') ? 'BOLLETTA_GAS' : 'BOLLETTA_LUCE');

function progressText(p: ReadProgress | null): string {
  if (p && p.ahead > 0) return tr('In attesa: documenti da leggere prima di questo: {{ahead}}', { ahead: p.ahead });
  if (p && p.pages > 1) return tr('Lettura della pagina {{page}} di {{pages}}…', { page: p.page, pages: p.pages });
  return tr('Lettura in corso: con foto e scansioni può servire un minuto');
}

function fmtDate(iso: string | null | undefined) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/** 5B.2 — nuovo cliente dalla lettura assistita di una bolletta (o C.I.) */
export function NewClientFromDocPage() {
  const { user } = useAuth();
  const { startCapture } = useSupportCapture();
  const navigate = useNavigate();
  const canAll = can(user, 'clients.all');
  const { other } = useAgentView();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  /** Perché l'anteprima non si vede: formato che il browser non disegna, o foto HEIC che il server non converte. */
  const [unseen, setUnseen] = useState('');
  const [res, setRes] = useState<AnalyzeResponse | null>(null);
  const [client, setClient] = useState<Record<string, string>>(EMPTY_CLIENT);
  const [conf, setConf] = useState<Record<string, number>>({});
  const [sps, setSps] = useState<SpDraft[]>([]);
  /** Tipo di documento con cui si archivia: lo propone la lettura, chi importa lo corregge. Più il testo facoltativo del nome. */
  const [docType, setDocType] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [agents, setAgents] = useState<Array<{ id: number; fullName: string; role: string }>>([]);
  const [agentId, setAgentId] = useState('');
  const [busy, setBusy] = useState(false);
  const [docZoom, setDocZoom] = useState(100);
  const [err, setErr] = useState('');
  /** Fase 22: scheda già esistente (stesso C.F./P.IVA) e campo segnalato dal server, per l'errore vicino al campo. */
  const [dupId, setDupId] = useState<number | null>(null);
  const [errField, setErrField] = useState('');
  const allowLeave = useAllowLeave();
  const toast = useToast();
  const confirmMissing = useConfirmMissing();
  const confirm = useConfirm();
  // Il riquadro dell'errore (con i link alla scheda esistente) è in alto, "Salva" in fondo: si porta in vista
  const errRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (err) errRef.current?.scrollIntoView({ block: 'center' }); }, [err]);
  // D14: documento caricato o campi compilati e non ancora salvati.
  const dirty = file != null || sps.length > 0 || JSON.stringify(client) !== JSON.stringify(EMPTY_CLIENT);
  useUnsavedChanges('new-client-from-doc', dirty);

  useEffect(() => {
    if (!canAll) return;
    api<{ users: Array<{ id: number; fullName: string; role: string; active: boolean }> }>('/api/users')
      .then((r) => setAgents(r.users.filter((u) => u.active)))
      .catch(() => undefined);
  }, [canAll]);

  // Anteprima del file scelto. Le foto HEIC non si vedono nel browser: il server ne prepara una copia JPEG, mentre la lettura prosegue
  useEffect(() => {
    setPreview(null);
    setUnseen('');
    if (!file) return;
    const left = new AbortController();
    let url = '';
    const show = (b: Blob) => {
      if (left.signal.aborted) return;
      url = URL.createObjectURL(b);
      setPreview(url);
    };
    if (/\.heic$/i.test(file.name)) {
      const fd = new FormData();
      fd.append('file', file);
      api<Response>('/api/extraction/preview', { method: 'POST', body: fd, signal: left.signal })
        .then((r) => r.blob())
        .then(show)
        .catch(() => { if (!left.signal.aborted) setUnseen(tr('La foto HEIC non si può mostrare: aprirla dal PC per confrontare i dati.')); });
    } else show(file);
    return () => { left.abort(); if (url) URL.revokeObjectURL(url); };
  }, [file]);

  /** A che punto è la lettura; si ferma scegliendo un altro file; lasciando la pagina continua, e si riprende dall'elenco in alto. */
  const [progress, setProgress] = useState<ReadProgress | null>(null);
  const reading = useRef<AbortController | null>(null);
  /** Dati come li ha scritti la lettura: se adesso sono diversi, li ha cambiati chi importa. */
  const readData = useRef(JSON.stringify([EMPTY_CLIENT, []]));
  const jobs = useJobRunner();

  const showRead = (r: AnalyzeResponse) => {
    setRes(r);
    const s = r.suggestion;
    const readClient = { ...EMPTY_CLIENT, ...s?.client };
    const readSps = s && s.supplyPoints.length
      ? s.supplyPoints.map((p) => ({ ...emptySp(p.commodity), code: p.code, ...Object.fromEntries(Object.entries(p.fields).map(([k, v]) => [k, String(v)])) }) as SpDraft)
      : [emptySp()];
    setClient(readClient);
    setConf(s?.confidence || {});
    setSps(readSps);
    readData.current = JSON.stringify([readClient, readSps]);
    // Una scansione che non si è potuta leggere non dice che cos'è: il tipo si sceglie prima di salvare
    const kind = r.analysis?.docKind;
    const read = kind === 'CARTA_IDENTITA' ? ID_DOC_CATEGORY_OF[s?.client.docTipo ?? ''] || 'CI_FRONTE_RETRO' : s?.supplyPoints.length ? billCategory(s.supplyPoints) : '';
    if (read) setDocType((chosen) => chosen || read);
  };
  // Lettura lasciata andare avanti da un'altra pagina: tornano il documento, il suo tipo e i dati letti
  useResumedJob(['document-read'], (job) => {
    setErr(''); setRes(null); setBusy(true);
    setDocType(job.resume?.category ?? '');
    setCustomLabel(job.resume?.customLabel ?? '');
    const mine = new AbortController();
    reading.current = mine;
    void (async () => {
      try {
        const r = await jobs.follow<AnalyzeResponse>(job.id, true);
        const blob = await (await api<Response>(`/api/jobs/${job.id}/file`)).blob();
        if (reading.current !== mine) return;
        setFile(new File([blob], job.about, { type: blob.type }));
        showRead(r);
        void dismissJob(job.id);
      } catch (e) {
        if (reading.current === mine) setErr((e as Error).message);
      } finally {
        if (reading.current === mine) { reading.current = null; setBusy(false); }
      }
    })();
  });

  const onFile = async (f: File | null) => {
    if (JSON.stringify([client, sps]) !== readData.current && !(await confirm({ title: tr('Modifiche non salvate'), message: tr('Leggendo un altro documento, i dati che hai scritto o corretto qui vanno persi.'), confirmLabel: tr('Leggi l\'altro documento'), danger: true }))) return;
    if (reading.current) { reading.current.abort(); jobs.stop(); }
    reading.current = null;
    setErr('');
    setRes(null);
    setProgress(null);
    setDupId(null);
    setErrField('');
    setDocType('');
    setFile(f);
    if (!f) { setBusy(false); return; }
    setBusy(true);
    const mine = new AbortController();
    reading.current = mine;
    const readId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const timer = window.setInterval(() => {
      api<{ progress: ReadProgress | null }>(`/api/extraction/progress/${readId}`, { signal: mine.signal })
        .then((p) => { if (reading.current === mine) setProgress(p.progress); })
        .catch(() => undefined);
    }, 1500);
    try {
      const fd = new FormData();
      fd.append('readId', readId);
      fd.append('category', docType);
      fd.append('customLabel', customLabel);
      fd.append('file', f);
      const r = await jobs.run<AnalyzeResponse>('/api/extraction/analyze', { method: 'POST', body: fd });
      if (reading.current !== mine) return;
      showRead(r);
    } catch (e) {
      if (reading.current === mine) setErr((e as Error).message);
    } finally {
      window.clearInterval(timer);
      if (reading.current === mine) { reading.current = null; setBusy(false); }
    }
  };

  const setC = (k: string, v: string) => {
    setClient((p) => ({ ...p, [k]: v }));
    if (k === errField) setErrField('');
  };
  const setSp = (i: number, k: keyof SpDraft, v: string) => setSps((p) => p.map((s, j) => (j === i ? { ...s, [k]: v } : s)));

  const checks = useMemo(() => {
    const isPrivate = client.clientType === 'PRIVATE';
    const rawCf = (client.codiceFiscale || '').trim();
    const cf = isPrivate ? validateCF(rawCf) : (rawCf.length === 11 ? validatePIVA(rawCf) : validateCF(rawCf));
    const piva = validatePIVA(client.partitaIva);
    const iban = validateIBAN(client.iban);
    const email = validateEmail(client.email);
    const pec = validatePEC(client.pec);
    const phone = validatePhone(client.cellulare);
    const cap = validateCAPForProv(client.residenzaCap, client.residenzaProv);
    const prov = validateProv(client.residenzaProv);
    const birthProv = validateProv(client.birthProv);
    return {
      cf: !rawCf || cf.ok,
      piva: piva.empty || piva.ok,
      iban: iban.empty || iban.ok,
      ibanReason: iban.reason,
      email,
      pec,
      phone,
      cap,
      prov,
      birthProv,
      mismatch: isPrivate ? cfMismatches(rawCf, client) : []
    };
  }, [client]);

  const isPriv = client.clientType === 'PRIVATE';
  const askDocType = () => {
    if (!file || docType) return false;
    setErr(tr('Scegli il tipo di documento: serve per archiviarlo.'));
    setErrField('category');
    return true;
  };

  const save = async () => {
    setErr('');
    setDupId(null);
    setErrField('');
    if (!checks.cf || !checks.piva || !checks.iban) { setErr(tr('Correggere i campi segnalati in rosso prima di salvare')); return; }
    if (askDocType()) return;
    // Il documento d'identità non è in questo modulo: si chiede nella scheda
    const missing: MissingKey[] = missingClient(client).filter((k) => k !== 'documento' && k !== 'rappresentante');
    if (!sps.some(hasData) || sps.some((s) => hasData(s) && !s.code.trim())) missing.push('codiceUtenza');
    if (!(await confirmMissing(missingLabels(missing), { note: tr('Senza nome la scheda si chiama «Cliente da completare».') }))) return;
    setBusy(true);
    try {
      const fd = new FormData();
      if (file) {
        fd.append('file', file);
        fd.append('category', docType);
        fd.append('customLabel', customLabel);
        fd.append('renameStandard', '1');
      }
      const body: Record<string, string> = {};
      for (const [k, v] of Object.entries(client)) if (v !== '') body[k] = v;
      if (!isPriv) { delete body.cognome; delete body.nome; }
      fd.append('data', JSON.stringify({ client: body, supplyPoints: sps.filter(hasData), assignedAgentId: agentId ? Number(agentId) : undefined }));
      const r = await api<{ clientId: number }>('/api/extraction/create-client', { method: 'POST', body: fd });
      toast.success(tr('Cliente creato.'));
      allowLeave();
      void navigate(`/clienti/${r.clientId}`);
    } catch (e) {
      setErr((e as Error).message);
      if (e instanceof ApiError) {
        setDupId(Number(e.data.duplicateClientId) || null);
        if (typeof e.data.field === 'string' && e.data.field !== 'supplyPoints') setErrField(e.data.field);
      }
    } finally {
      setBusy(false);
    }
  };

  const attachTo = async (clientId: number) => {
    if (!file || askDocType()) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('clientId', String(clientId));
      fd.append('category', docType);
      fd.append('customLabel', customLabel);
      fd.append('renameStandard', '1');
      fd.append('files', file);
      await api('/api/media/upload', { method: 'POST', body: fd });
      toast.success(tr('Documento allegato alla scheda esistente.'));
      allowLeave();
      void navigate(`/clienti/${clientId}/allegati`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const inp = (k: string, label: string, opts: { bad?: boolean; ok?: boolean; required?: boolean; invalidText?: string; type?: string; w?: string; ex?: string } = {}) => {
    const val = client[k] || '';
    const isValid = opts.bad !== undefined ? !opts.bad : (opts.ok ?? true);
    const hasBadge = opts.bad !== undefined || opts.ok !== undefined || opts.required;
    return (
      <Field className={opts.w || ''} error={errField === k && err} label={<>
        {label}
        {hasBadge && <ValidationBadge value={val} isValid={isValid} required={opts.required} invalidText={opts.invalidText} />}
        {conf[k] !== undefined && val && <span className={`ml-1 text-xs font-medium ${conf[k] >= 85 ? 'text-emerald-700' : 'text-amber-700'}`}>{tr('letto')}</span>}
      </>}>
        <Input
          type={opts.type || 'text'}
          placeholder={opts.ex}
          value={val}
          onChange={(e) => setC(k, e.target.value)}
          className={errField === k ? fieldErrorClass : hasBadge ? fieldToneClass(val, isValid) : (conf[k] !== undefined && val ? 'border-emerald-300 bg-emerald-50/40' : '')}
          aria-invalid={opts.bad || errField === k || undefined}
        />
      </Field>
    );
  };

  const spInp = (i: number, k: keyof SpDraft, label: string, w = '', ex?: string) => (
    <Field className={w} label={label}>
      <Input placeholder={ex} value={sps[i][k]} onChange={(e) => setSp(i, k, e.target.value)} />
    </Field>
  );

  const spSel = (i: number, k: keyof SpDraft, label: string, options: Array<[string, string]>, w = 'col-span-2') => (
    <Field className={w} label={label}>
      <Select value={sps[i][k]} onChange={(e) => setSp(i, k, e.target.value)}>
        <option value="">—</option>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </Select>
    </Field>
  );

  return (
    <div className="space-y-5 text-xs">
      <Breadcrumbs fallbackBack={{ path: '/clienti', label: tr('Clienti') }} currentLabel={tr('Nuovo cliente da bolletta')} />
      <PageHeader title={tr('Nuovo cliente da bolletta')} info={tr('I dati letti dal documento riempiono il modulo: controllali e salva. Con foto e scansioni qualche carattere può essere sbagliato.')} />

      <label className="flex flex-col items-center justify-center gap-2 p-6 rounded-lg border-2 border-dashed border-brand bg-white hover:bg-sky-50 cursor-pointer focus-ring">
        {busy && !res ? <Loader2 className="w-6 h-6 text-sky-700 animate-spin" /> : <FileUp className="w-6 h-6 text-sky-700" />}
        <span className="font-semibold text-brand-strong">{file ? file.name : tr('Scegli la bolletta (PDF) o la foto del documento')}</span>
        <span className="text-muted" aria-live="polite">{busy && !res ? progressText(progress) : tr('PDF, JPG, PNG, HEIC, BMP fino a 25 MB')}</span>
        <input type="file" accept=".pdf,.jpg,.jpeg,.png,.heic,.bmp,.webp" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onFile(f); }} />
      </label>

      {/* Il tipo lo propone la lettura: compare insieme ai dati, da confermare o correggere */}
      {file && !busy && (
        <div className={`${cardClass} p-4`}>
          <DocumentClassifyFields
            category={docType}
            onCategoryChange={(v) => { setDocType(v); if (errField === 'category') { setErrField(''); setErr(''); } }}
            customLabel={customLabel}
            onCustomLabelChange={setCustomLabel}
            sampleFilename={file?.name || 'documento.pdf'}
            errorText={errField === 'category' && err}
            compact
          />
        </div>
      )}

      {err && (
        <Notice ref={errRef} tone="error" className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span>{err}</span>
          {dupId && (
            <>
              <Link to={`/clienti/${dupId}`} className="font-semibold text-brand tap-link hover:underline">{tr('Apri la scheda esistente')}</Link>
              {file && (
                <Button variant="link" disabled={busy} onClick={() => attachTo(dupId)} className="text-emerald-800">
                  {tr('Allega il documento a quella scheda')}
                </Button>
              )}
            </>
          )}
        </Notice>
      )}

      {res && (
        <div className="campi-scritti grid grid-cols-1 xl:grid-cols-2 gap-5">
          <div className="space-y-4">
            {res.isScan ? (
              <Notice tone="warning">{res.message}</Notice>
            ) : res.analysis?.ocr ? (
              <Notice tone="warning" className="space-y-1">
                <div>{tr('Documento letto{{v}}{{v2}}{{v3}}{{v4}}. I campi in verde sono stati letti dal documento.', { v: res.analysis?.supplier ? ` · ${res.analysis.supplier}` : '', v2: res.analysis?.docDate ? tr(' · emesso il {{docDate}}', { docDate: fmtDate(res.analysis.docDate) }) : '', v3: res.analysis?.offerName ? tr(' · offerta {{offerName}}', { offerName: res.analysis.offerName }) : '', v4: res.analysis?.ceExpiry ? tr(' · condizioni economiche fino al {{ceExpiry}}', { ceExpiry: fmtDate(res.analysis.ceExpiry) }) : '' })}</div>
                <div>{tr('Dati letti da una foto o scansione: confronta con il documento ogni cifra, soprattutto POD, PDR e codice fiscale.')}</div>
              </Notice>
            ) : (
              <Notice tone="success">
                {tr('Documento letto{{v}}{{v2}}{{v3}}{{v4}}. I campi in verde sono stati letti dal documento.', { v: res.analysis?.supplier ? ` · ${res.analysis.supplier}` : '', v2: res.analysis?.docDate ? tr(' · emesso il {{docDate}}', { docDate: fmtDate(res.analysis.docDate) }) : '', v3: res.analysis?.offerName ? tr(' · offerta {{offerName}}', { offerName: res.analysis.offerName }) : '', v4: res.analysis?.ceExpiry ? tr(' · condizioni economiche fino al {{ceExpiry}}', { ceExpiry: fmtDate(res.analysis.ceExpiry) }) : '' })}
              </Notice>
            )}

            {res.duplicates.length > 0 && (
              <Notice tone="warning" title={tr('Possibile cliente già presente')} className="space-y-1.5">
                {res.duplicates.map((d, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <span><b>{d.displayName}</b> — {d.reason}</span>
                    {d.clientId && (
                      <>
                        <Link to={`/clienti/${d.clientId}`} className="font-semibold text-brand tap-link hover:underline">{tr('Apri scheda')}</Link>
                        <Button variant="link" disabled={busy} onClick={() => attachTo(d.clientId!)} className="text-emerald-800">
                          {tr('Allega il documento a questa scheda')}
                        </Button>
                      </>
                    )}
                  </div>
                ))}
              </Notice>
            )}

            <div className={cardClass}>
              <CardHeader
                title={tr('Anagrafica')}
                actions={
                  <Select aria-label={tr('Tipo cliente')} value={client.clientType} onChange={(e) => setC('clientType', e.target.value)} className="w-auto">
                    <option value="PRIVATE">{tr('Privato')}</option>
                    <option value="BUSINESS">{tr('Azienda / P.IVA')}</option>
                    <option value="CONDOMINIUM">{tr('Condominio')}</option>
                  </Select>
                }
              />
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {isPriv ? (
                    <>
                      {inp('cognome', tr('Cognome'), { ex: EXAMPLE.cognome, required: true, w: 'col-span-2' })}
                      {inp('nome', tr('Nome'), { ex: EXAMPLE.nome, required: true, w: 'col-span-2' })}
                    </>
                  ) : (
                    inp('ragioneSociale', tr('Ragione sociale'), { ex: EXAMPLE.ragioneSociale, required: true, w: 'col-span-2 md:col-span-4' })
                  )}
                  {inp('codiceFiscale', tr('Codice fiscale'), { ex: EXAMPLE.codiceFiscale, bad: !checks.cf, w: 'col-span-2' })}
                  {inp('partitaIva', tr('Partita IVA'), { ex: EXAMPLE.partitaIva, bad: !checks.piva, w: 'col-span-2' })}
                  {isPriv && (
                    <>
                      {inp('sesso', tr('Sesso (M/F)'), { ex: EXAMPLE.sesso, ok: !client.sesso || ['M', 'F'].includes(client.sesso.toUpperCase()) })}
                      {inp('birthDate', tr('Data di nascita'), { type: 'date' })}
                      {inp('birthPlace', tr('Luogo di nascita'), { ex: EXAMPLE.comune })}
                      {inp('birthProv', tr('Prov.'), { ex: EXAMPLE.provincia, ok: checks.birthProv })}
                    </>
                  )}
                  {inp('email', tr('Email'), { ex: EXAMPLE.email, ok: checks.email, w: 'col-span-2' })}
                  {inp('cellulare', tr('Cellulare'), { ex: EXAMPLE.cellulare, ok: checks.phone })}
                  {inp('pec', 'PEC', { ex: EXAMPLE.pec, ok: checks.pec, invalidText: tr('PEC non valida') })}
                  {inp('iban', 'IBAN', { ex: EXAMPLE.iban, bad: !checks.iban, invalidText: checks.ibanReason === 'cin' ? tr('CIN IBAN errato') : tr('IBAN non valido'), w: 'col-span-2 md:col-span-4' })}
                  <Field className="col-span-2 md:col-span-4" label={tr('Residenza: via')}>
                    <AddressSearch placeholder={EXAMPLE.via} value={{ via: client.residenzaVia, civico: client.residenzaCiv, cap: client.residenzaCap, comune: client.residenzaComune, provincia: client.residenzaProv }} onVia={(v) => setC('residenzaVia', v)}
                      onPick={(a) => setClient((p) => ({ ...p, residenzaVia: a.via, residenzaCiv: a.civico, residenzaCap: a.cap, residenzaComune: a.comune, residenzaProv: a.provincia }))} />
                  </Field>
                  {inp('residenzaCiv', tr('Civico'), { ex: EXAMPLE.civico })}
                  {inp('residenzaCap', 'CAP', { ex: EXAMPLE.cap, ok: checks.cap, invalidText: tr('CAP non coerente') })}
                  {inp('residenzaComune', tr('Comune'), { ex: EXAMPLE.comune, w: 'col-span-2 md:col-span-3' })}
                  {inp('residenzaProv', tr('Prov.'), { ex: EXAMPLE.provincia, ok: checks.prov })}
                </div>
                {checks.mismatch.length > 0 && (
                  <p role="status" className="text-rose-700 font-medium">{tr('Attenzione: il codice fiscale non corrisponde a {{list}}.', { list: checks.mismatch.map((x) => CF_PARTS[x]).join(', ') })}</p>
                )}
                {conf.residenzaVia !== undefined && (
                  <p className="text-xs text-muted">{tr('Residenza presa dal recapito della bolletta: verificala con il cliente.')}</p>
                )}
              </div>
            </div>

            <div className={cardClass}>
              <CardHeader
                title={tr('Forniture')}
                actions={
                  <Button variant="link" onClick={() => setSps((p) => [...p, emptySp()])}><Plus className="w-3.5 h-3.5" /> {tr('Aggiungi fornitura')}</Button>
                }
              />
              <div className="p-4 space-y-3">
                {sps.map((s, i) => (
                  <div key={i} className="border border-line rounded-md p-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
                      <span className="font-mono text-[11px] text-muted tabular-nums">#{i + 1}</span>
                      <Select aria-label={tr('Fornitura {{n}}: luce o gas', { n: i + 1 })} value={s.commodity} onChange={(e) => setSp(i, 'commodity', e.target.value)} className="w-auto font-semibold">
                        <option value="LUCE">{tr('Luce (POD)')}</option>
                        <option value="GAS">{tr('Gas (PDR)')}</option>
                      </Select>
                      <div className="order-last md:order-none md:min-w-0 md:flex-1 flex items-center gap-1.5">
                        <Input aria-label={tr('Fornitura {{n}}: codice', { n: i + 1 })} value={s.code} onChange={(e) => setSp(i, 'code', e.target.value.toUpperCase())} placeholder={s.commodity === 'LUCE' ? EXAMPLE.pod : EXAMPLE.pdr} className={`font-mono flex-1 ${fieldToneClass(s.code, s.commodity === 'LUCE' ? validatePOD(s.code) : validatePDR(s.code))}`} />
                        <ValidationBadge
                          value={s.code}
                          isValid={s.commodity === 'LUCE' ? validatePOD(s.code) : validatePDR(s.code)}
                          validText={s.commodity === 'LUCE' && distributorFromPod(s.code) ? tr('Valido · {{d}}', { d: distributorFromPod(s.code)! }) : tr('Valido')}
                          invalidText={s.commodity === 'LUCE' ? tr('POD errato') : tr('PDR errato')}
                        />
                      </div>
                      <IconButton onClick={() => setSps((p) => p.filter((_, j) => j !== i))} danger label={tr('Rimuovi')} className="ml-auto md:ml-0"><Trash2 className="w-4 h-4" /></IconButton>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                      <Field className="col-span-2 md:col-span-6" label={tr('Via')}>
                        <AddressSearch placeholder={EXAMPLE.via} value={s} onVia={(v) => setSp(i, 'via', v)} onPick={(a) => setSps((p) => p.map((x, j) => (j === i ? { ...x, ...a } : x)))} />
                      </Field>
                      {spInp(i, 'civico', tr('Civico'), '', EXAMPLE.civico)}
                      <Field label={<>CAP<ValidationBadge value={s.cap} isValid={validateCAPForProv(s.cap, s.provincia)} /></>}>
                        <Input placeholder={EXAMPLE.cap} maxLength={5} value={s.cap} onChange={(e) => setSp(i, 'cap', e.target.value)} className={fieldToneClass(s.cap, validateCAPForProv(s.cap, s.provincia))} />
                      </Field>
                      <Field label={<>{tr('Prov.')}<ValidationBadge value={s.provincia} isValid={validateProv(s.provincia)} /></>}>
                        <Input placeholder={EXAMPLE.provincia} maxLength={2} value={s.provincia} onChange={(e) => setSp(i, 'provincia', e.target.value.toUpperCase())} className={`uppercase ${fieldToneClass(s.provincia, validateProv(s.provincia))}`} />
                      </Field>
                      {spInp(i, 'comune', tr('Comune'), 'col-span-2 md:col-span-3', EXAMPLE.comune)}
                      {spInp(i, 'fornitoreAttuale', tr('Fornitore attuale'), 'col-span-2 md:col-span-3', EXAMPLE.fornitore)}
                      <Field className="col-span-2 md:col-span-3" label={tr('Distributore')}>
                        <DistributorSelect
                          commodity={s.commodity}
                          value={s.distributore || ''}
                          onChange={(v) => setSp(i, 'distributore', v)}
                        />
                      </Field>
                      {s.commodity === 'LUCE' ? spInp(i, 'potenzaImpegnataKw', tr('Potenza kW'), '', EXAMPLE.potenza) : (
                        <Field label={<>REMI<ValidationBadge value={s.gasRemi} isValid={validateRemi(s.gasRemi)} /></>}>
                          <Input placeholder={EXAMPLE.remi} value={s.gasRemi} onChange={(e) => setSp(i, 'gasRemi', e.target.value.toUpperCase())} className={`font-mono ${fieldToneClass(s.gasRemi, validateRemi(s.gasRemi))}`} />
                        </Field>
                      )}
                      {spInp(i, 'consumoAnnuo', s.commodity === 'LUCE' ? tr('Consumo kWh/anno') : tr('Consumo Smc/anno'), '', s.commodity === 'LUCE' ? EXAMPLE.consumoLuce : EXAMPLE.consumoGas)}
                      {s.commodity === 'GAS' && spInp(i, 'gasMatricola', tr('Matricola'), 'col-span-2', EXAMPLE.matricola)}
                      {s.commodity === 'GAS' && spInp(i, 'gasClasseCalibro', tr('Classe'), '', EXAMPLE.classe)}
                      {s.commodity === 'GAS' && spInp(i, 'codiceUso', tr('Codice / categoria d\'uso'), 'col-span-2', EXAMPLE.codiceUso)}
                      {s.commodity === 'LUCE' && spSel(i, 'tensione', tr('Tensione'), [['BT_230', tr('Bassa tensione 230 V')], ['BT_400', tr('Bassa tensione 400 V')], ['MT', tr('Media tensione')]], 'col-span-2 md:col-span-4')}
                      {s.commodity === 'LUCE' && spSel(i, 'fasi', tr('Fasi'), [['MONOFASE', tr('Monofase')], ['TRIFASE', tr('Trifase')]])}
                      {s.commodity === 'LUCE' && spSel(i, 'opzioneTariffaria', tr('Opzione tariffaria'), [['MONORARIA', tr('Monoraria')], ['BIORARIA', tr('Bioraria')], ['MULTIORARIA', tr('Multioraria (fasce)')]])}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              {canAll && agents.length > 0 && (
                <Select aria-label={tr('Agente')} value={agentId} onChange={(e) => setAgentId(e.target.value)} className="w-auto">
                  <option value="">{other ? tr('Assegna a {{name}}', { name: other.fullName }) : tr('Assegna a me')}</option>
                  {agents.map((a) => <option key={a.id} value={a.id}>{a.fullName} ({a.role})</option>)}
                </Select>
              )}
              <Button disabled={busy} onClick={save} variant="primary">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {tr('Crea cliente e archivia il documento')}
              </Button>
            </div>
          </div>

          <div className={`${cardClass} overflow-hidden min-h-[480px] h-[80vh] flex flex-col xl:sticky self-start`} style={{ top: 'calc(var(--topbar-h, 102px) + 1rem)' }}>
            <div className="px-3 py-1.5 border-b border-line bg-head flex items-center justify-between gap-2 text-xs shrink-0">
              <span className="font-semibold text-slate-700 truncate">{file?.name || tr('Anteprima documento')}</span>
              <Button size="xs" onClick={startCapture} icon={<Camera className="w-3.5 h-3.5" aria-hidden="true" />}>{tr('Screenshot')}</Button>
            </div>
            {unseen ? (
              <div role="status" className="p-4 text-slate-600">{unseen}</div>
            ) : preview && file?.type === 'application/pdf' ? (
              <PdfInteractiveViewer src={preview} />
            ) : preview ? (
              <ImageView
                src={preview}
                name={tr('Anteprima documento')}
                zoom={docZoom}
                rotation={0}
                onZoomChange={setDocZoom}
                onState={(st) => { if (st === 'failed') setUnseen(tr('Il browser non mostra questo formato: aprire la foto dal PC per confrontare i dati.')); }}
              />
            ) : file ? (
              <div role="status" className="p-4 text-slate-600">{tr('Preparazione dell\'anteprima…')}</div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
