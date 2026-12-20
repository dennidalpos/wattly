import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, FileUp, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { api, ApiError, can } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { validateCF, validateIBAN, validatePIVA } from '@shared/validators';
import { useAllowLeave, useToast, useUnsavedChanges } from '../components/ui';
import { tr } from '../i18n';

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
}

interface AnalyzeResponse {
  isScan: boolean;
  message?: string;
  analysis: { supplier: string | null; docDate: string | null; offerName: string | null; ceExpiry: string | null; holderName: string | null } | null;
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
  tipologiaCliente: '', potenzaImpegnataKw: '', consumoAnnuo: '', gasRemi: '', gasMatricola: '', gasClasseCalibro: ''
});

function fmtDate(iso: string | null | undefined) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/** 5B.2 — nuovo cliente dalla lettura assistita di una bolletta (o C.I.) */
export function NewClientFromDocPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canAll = can(user, 'clients.all');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [res, setRes] = useState<AnalyzeResponse | null>(null);
  const [client, setClient] = useState<Record<string, string>>(EMPTY_CLIENT);
  const [conf, setConf] = useState<Record<string, number>>({});
  const [sps, setSps] = useState<SpDraft[]>([]);
  const [agents, setAgents] = useState<Array<{ id: number; fullName: string; role: string }>>([]);
  const [agentId, setAgentId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  /** Fase 22: scheda già esistente (stesso C.F./P.IVA) e campo segnalato dal server, per l'errore vicino al campo. */
  const [dupId, setDupId] = useState<number | null>(null);
  const [errField, setErrField] = useState('');
  const allowLeave = useAllowLeave();
  const toast = useToast();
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

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const onFile = async (f: File | null) => {
    setErr('');
    setRes(null);
    setFile(f);
    if (preview) URL.revokeObjectURL(preview);
    setPreview(f ? URL.createObjectURL(f) : null);
    if (!f) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await api<AnalyzeResponse>('/api/extraction/analyze', { method: 'POST', body: fd });
      setRes(r);
      const s = r.suggestion;
      setClient({ ...EMPTY_CLIENT, ...(s?.client || {}) });
      setConf(s?.confidence || {});
      setSps(
        s && s.supplyPoints.length
          ? s.supplyPoints.map((p) => ({ ...emptySp(p.commodity), code: p.code, ...Object.fromEntries(Object.entries(p.fields).map(([k, v]) => [k, String(v)])) }) as SpDraft)
          : [emptySp()]
      );
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const setC = (k: string, v: string) => {
    setClient((p) => ({ ...p, [k]: v }));
    if (k === errField) setErrField('');
  };
  const setSp = (i: number, k: keyof SpDraft, v: string) => setSps((p) => p.map((s, j) => (j === i ? { ...s, [k]: v } : s)));

  const checks = useMemo(() => {
    const cf = validateCF(client.codiceFiscale);
    const piva = validatePIVA(client.partitaIva);
    const iban = validateIBAN(client.iban);
    return { cf: cf.empty || cf.ok, piva: piva.empty || piva.ok, iban: iban.empty || iban.ok };
  }, [client]);

  const isPriv = client.clientType === 'PRIVATE';

  const save = async () => {
    setErr('');
    setDupId(null);
    setErrField('');
    if (isPriv && !client.cognome.trim()) { setErr(tr('Inserire almeno il cognome')); return; }
    if (!isPriv && !client.ragioneSociale.trim()) { setErr(tr('Inserire la ragione sociale')); return; }
    if (!checks.cf || !checks.piva || !checks.iban) { setErr(tr('Correggere i campi segnalati in rosso prima di salvare')); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      if (file) fd.append('file', file);
      const body: Record<string, string> = {};
      for (const [k, v] of Object.entries(client)) if (v !== '') body[k] = v;
      if (!isPriv) { delete body.cognome; delete body.nome; }
      fd.append('data', JSON.stringify({ client: body, supplyPoints: sps.filter((s) => s.code.trim()), assignedAgentId: agentId ? Number(agentId) : undefined }));
      const r = await api<{ clientId: number }>('/api/extraction/create-client', { method: 'POST', body: fd });
      toast.success(tr('Cliente creato.'));
      allowLeave();
      navigate(`/clienti/${r.clientId}`);
    } catch (e) {
      setErr((e as Error).message);
      if (e instanceof ApiError) {
        setDupId(Number(e.data.duplicateClientId) || null);
        if (typeof e.data.field === 'string' && e.data.field !== 'code') setErrField(e.data.field);
      }
    } finally {
      setBusy(false);
    }
  };

  const attachTo = async (clientId: number) => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('clientId', String(clientId));
      const comms = new Set(sps.filter((s) => s.code).map((s) => s.commodity));
      fd.append('category', comms.size === 1 && comms.has('GAS') ? 'BOLLETTA_GAS' : 'BOLLETTA_LUCE');
      fd.append('files', file);
      await api('/api/media/upload', { method: 'POST', body: fd });
      toast.success(tr('Documento allegato alla scheda esistente.'));
      allowLeave();
      navigate(`/clienti/${clientId}?tab=documenti`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const inp = (k: string, label: string, opts: { bad?: boolean; type?: string; w?: string } = {}) => (
    <div className={opts.w || ''}>
      <label className="block font-bold text-slate-600 mb-1">
        {label}
        {conf[k] !== undefined && client[k] && <span className={`ml-1 text-xs font-semibold ${conf[k] >= 85 ? 'text-emerald-700' : 'text-amber-700'}`}>{tr('letto')}</span>}
      </label>
      <input
        type={opts.type || 'text'}
        value={client[k] || ''}
        onChange={(e) => setC(k, e.target.value)}
        className={`w-full border rounded-lg px-2.5 py-1.5 ${opts.bad || errField === k ? 'border-rose-400 bg-rose-50' : conf[k] !== undefined && client[k] ? 'border-emerald-300 bg-emerald-50/40' : 'border-slate-300'}`}
        aria-invalid={opts.bad || errField === k || undefined}
      />
      {errField === k && err && <p role="alert" className="mt-1 text-xs font-semibold text-rose-700">{err}</p>}
    </div>
  );

  const spInp = (i: number, k: keyof SpDraft, label: string, w = '') => (
    <div className={w}>
      <label className="block font-bold text-slate-600 mb-1">{label}</label>
      <input value={sps[i][k]} onChange={(e) => setSp(i, k, e.target.value)} className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5" />
    </div>
  );

  return (
    <div className="space-y-5 text-xs">
      <div className="flex items-center gap-3">
        <Link to="/clienti" className="p-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"><ArrowLeft className="w-4 h-4" /></Link>
        <div>
          <h1 className="text-xl font-extrabold text-slate-900">{tr('Nuovo cliente da bolletta')}</h1>
          <p className="text-slate-500">{tr('Carica la bolletta in PDF: i dati leggibili vengono proposti nel modulo. Controlla, completa e salva. Per foto e scansioni il modulo resta da compilare a mano.')}</p>
        </div>
      </div>

      <label className="flex flex-col items-center justify-center gap-2 p-6 rounded-xl border-2 border-dashed border-sky-300 bg-sky-50/50 hover:bg-sky-50 cursor-pointer">
        {busy && !res ? <Loader2 className="w-6 h-6 text-sky-700 animate-spin" /> : <FileUp className="w-6 h-6 text-sky-700" />}
        <span className="font-bold text-sky-900">{file ? file.name : tr('Scegli la bolletta (PDF) o la foto del documento')}</span>
        <span className="text-slate-500">{tr('PDF, JPG, PNG fino a 25 MB')}</span>
        <input type="file" accept=".pdf,.jpg,.jpeg,.png,.heic,.bmp,.webp" className="hidden" onChange={(e) => onFile(e.target.files?.[0] || null)} />
      </label>

      {err && (
        <div ref={errRef} role="alert" className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-semibold flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span>{err}</span>
          {dupId && (
            <>
              <Link to={`/clienti/${dupId}`} className="font-bold text-sky-800 hover:underline">{tr('Apri la scheda esistente')}</Link>
              {file && (
                <button type="button" disabled={busy} onClick={() => attachTo(dupId)} className="font-bold text-emerald-800 hover:underline cursor-pointer">
                  {tr('Allega il documento a quella scheda')}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {res && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <div className="space-y-4">
            {res.isScan ? (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold">{res.message}</div>
            ) : (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">
                {tr('Documento letto{{v}}{{v2}}{{v3}}{{v4}}. I campi in verde sono stati letti dal documento.', { v: res.analysis?.supplier ? ` · ${res.analysis.supplier}` : '', v2: res.analysis?.docDate ? tr(' · emesso il {{docDate}}', { docDate: fmtDate(res.analysis.docDate) }) : '', v3: res.analysis?.offerName ? tr(' · offerta {{offerName}}', { offerName: res.analysis.offerName }) : '', v4: res.analysis?.ceExpiry ? tr(' · condizioni economiche fino al {{ceExpiry}}', { ceExpiry: fmtDate(res.analysis.ceExpiry) }) : '' })}
              </div>
            )}

            {res.duplicates.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 space-y-1.5">
                <div className="font-extrabold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> {tr('Possibile cliente già presente')}</div>
                {res.duplicates.map((d, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <span><b>{d.displayName}</b> — {d.reason}</span>
                    {d.clientId && (
                      <>
                        <Link to={`/clienti/${d.clientId}`} className="font-bold text-sky-800 hover:underline">{tr('Apri scheda')}</Link>
                        <button type="button" disabled={busy} onClick={() => attachTo(d.clientId!)} className="font-bold text-emerald-800 hover:underline cursor-pointer">
                          {tr('Allega il documento a questa scheda')}
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-extrabold text-slate-900 text-sm">{tr('Anagrafica')}</h2>
                <select value={client.clientType} onChange={(e) => setC('clientType', e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1.5">
                  <option value="PRIVATE">{tr('Privato')}</option>
                  <option value="BUSINESS">{tr('Azienda / P.IVA')}</option>
                  <option value="CONDOMINIUM">{tr('Condominio')}</option>
                </select>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {isPriv ? (
                  <>
                    {inp('cognome', tr('Cognome'), { w: 'col-span-2' })}
                    {inp('nome', tr('Nome'), { w: 'col-span-2' })}
                  </>
                ) : (
                  inp('ragioneSociale', tr('Ragione sociale'), { w: 'col-span-4' })
                )}
                {inp('codiceFiscale', tr('Codice fiscale'), { bad: !checks.cf, w: 'col-span-2' })}
                {inp('partitaIva', tr('Partita IVA'), { bad: !checks.piva, w: 'col-span-2' })}
                {isPriv && (
                  <>
                    {inp('sesso', tr('Sesso (M/F)'))}
                    {inp('birthDate', tr('Data di nascita'), { type: 'date' })}
                    {inp('birthPlace', tr('Luogo di nascita'))}
                    {inp('birthProv', tr('Prov.'))}
                  </>
                )}
                {inp('email', tr('Email'), { w: 'col-span-2' })}
                {inp('cellulare', tr('Cellulare'))}
                {inp('pec', 'PEC')}
                {inp('iban', 'IBAN', { bad: !checks.iban, w: 'col-span-4' })}
                {inp('residenzaVia', tr('Residenza: via'), { w: 'col-span-2' })}
                {inp('residenzaCiv', tr('Civico'))}
                {inp('residenzaCap', 'CAP')}
                {inp('residenzaComune', tr('Comune'), { w: 'col-span-3' })}
                {inp('residenzaProv', tr('Prov.'))}
              </div>
              {conf.residenzaVia !== undefined && (
                <p className="text-xs text-slate-500">{tr('L\'indirizzo di residenza è proposto dall\'indirizzo di recapito della bolletta: verificarlo con il cliente.')}</p>
              )}
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-slate-900 text-sm">{tr('Utenze')}</h2>
                <button type="button" onClick={() => setSps((p) => [...p, emptySp()])} className="inline-flex items-center gap-1 font-bold text-sky-800 hover:underline cursor-pointer"><Plus className="w-3.5 h-3.5" /> {tr('Aggiungi utenza')}</button>
              </div>
              {sps.map((s, i) => (
                <div key={i} className="border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <select value={s.commodity} onChange={(e) => setSp(i, 'commodity', e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1.5 font-bold">
                      <option value="LUCE">{tr('Luce (POD)')}</option>
                      <option value="GAS">{tr('Gas (PDR)')}</option>
                    </select>
                    <input value={s.code} onChange={(e) => setSp(i, 'code', e.target.value.toUpperCase())} placeholder={s.commodity === 'LUCE' ? tr('IT001E…') : tr('PDR 14 cifre')} className="flex-1 border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono" />
                    <button type="button" onClick={() => setSps((p) => p.filter((_, j) => j !== i))} className="p-1.5 text-rose-700 cursor-pointer" title={tr('Rimuovi')}><Trash2 className="w-4 h-4" /></button>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                    {spInp(i, 'via', tr('Via'), 'col-span-2 md:col-span-3')}
                    {spInp(i, 'civico', tr('Civico'))}
                    {spInp(i, 'cap', 'CAP')}
                    {spInp(i, 'provincia', tr('Prov.'))}
                    {spInp(i, 'comune', tr('Comune'), 'col-span-2 md:col-span-3')}
                    {spInp(i, 'fornitoreAttuale', tr('Fornitore attuale'), 'col-span-2 md:col-span-3')}
                    {s.commodity === 'LUCE' ? spInp(i, 'potenzaImpegnataKw', tr('Potenza kW')) : spInp(i, 'gasRemi', 'REMI')}
                    {spInp(i, 'consumoAnnuo', s.commodity === 'LUCE' ? tr('Consumo kWh/anno') : tr('Consumo Smc/anno'))}
                    {s.commodity === 'GAS' && spInp(i, 'gasMatricola', tr('Matricola'), 'col-span-2')}
                    {s.commodity === 'GAS' && spInp(i, 'gasClasseCalibro', tr('Classe'))}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              {canAll && agents.length > 0 && (
                <select value={agentId} onChange={(e) => setAgentId(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-2">
                  <option value="">{tr('Assegna a me')}</option>
                  {agents.map((a) => <option key={a.id} value={a.id}>{a.fullName} ({a.role})</option>)}
                </select>
              )}
              <button type="button" disabled={busy} onClick={save} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {tr('Crea cliente e archivia il documento')}
              </button>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden min-h-[480px] xl:sticky xl:top-4 self-start">
            {preview && file?.type === 'application/pdf' ? (
              <iframe title={tr('Anteprima documento')} src={preview} className="w-full h-[80vh]" />
            ) : preview ? (
              <img src={preview} alt={tr('Anteprima documento')} className="w-full object-contain max-h-[80vh]" />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
