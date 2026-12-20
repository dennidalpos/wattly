import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, Calculator, Download, FileCheck2, FileUp,
  RefreshCw, Save, Settings, Sparkles, UserPlus
} from 'lucide-react';
import { computeCF, computePdfValidationState, validateCF } from '@shared/validators';
import { api, apiDownloadBlob, ApiError, can } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../components/ConfirmDialog';
import { ComuneAutocomplete, type ComuneHit } from '../components/ComuneAutocomplete';
import { fieldToneClass, ValidationBadge } from '../components/ValidationBadge';
import { useAllowLeave, useFormSnapshot, useToast } from '../components/ui';
import { messageToEnglish } from '@shared/messages-en';
import { lang, tr } from '../i18n';

/** Messaggi dei controlli condivisi nella lingua scelta. */
const msg = (text: string) => (lang === 'en' ? messageToEnglish(text) : text);

interface ParsedMatch {
  id: number;
  displayName: string;
  clientType: string;
  reason: string;
}

export function PdfUniversalPage() {
  const { user } = useAuth();
  const nav = useNavigate();
  const confirm = useConfirm();
  const [searchParams] = useSearchParams();
  /** Campo del modulo segnalato dal server (Fase 22): l'errore compare anche sotto quel campo. */
  const [errField, setErrField] = useState<{ key: string; text: string } | null>(null);
  const [mode, setMode] = useState<'privati' | 'business'>('privati');
  const [clients, setClients] = useState<Array<{ id: number; displayName: string; clientType: string }>>([]);
  const [selectedClientId, setSelectedClientId] = useState(searchParams.get('clientId') || '');
  const [values, setValues] = useState<Record<string, string>>({});
  const [checkboxes, setCheckboxes] = useState<Record<string, boolean>>({});
  const [saveToDb, setSaveToDb] = useState(true);
  const [attachToClient, setAttachToClient] = useState(true);
  const [loading, setLoading] = useState(false);
  const toast = useToast();
  const [birthBelfiore, setBirthBelfiore] = useState('');

  // Inverse PDF import state
  const [uploadedPdfFile, setUploadedPdfFile] = useState<File | null>(null);
  const [parsedSummary, setParsedSummary] = useState<{ fieldCount: number; matchedClients: ParsedMatch[] } | null>(null);
  /** Esito dell'import: resta in pagina perché contiene il link alla scheda; gli altri esiti sono notifiche. */
  const [imported, setImported] = useState<{ clientId: number; text: string } | null>(null);

  // Admin template settings
  const [showTplAdmin, setShowTplAdmin] = useState(false);
  const [tplCfg, setTplCfg] = useState({ agencyName: '', subtitle: '', versionLabel: '', defaultFooterNote: '' });

  // D14: dati del modulo diversi dall'ultimo caricamento/salvataggio (scheda cliente, import PDF o PDF generato).
  const { markSaved } = useFormSnapshot('scheda-raccolta-dati', { mode, values, checkboxes });
  const allowLeave = useAllowLeave();

  const loadClientsList = () =>
    api<{ clients: Array<{ id: number; displayName: string; clientType: string }> }>('/api/clients').then((res) => {
      setClients(res.clients);
    });

  useEffect(() => {
    loadClientsList();
    api<{ settings: any }>('/api/pdf-forms/templates/settings').then((res) => {
      if (res.settings) setTplCfg(res.settings);
    });
  }, []);

  const loadFromClient = async (cid: string) => {
    if (!cid) return;
    setSelectedClientId(cid);
    setParsedSummary(null);
    setImported(null);
    let res: { mode: 'privati' | 'business'; values: Record<string, string>; checkboxes: Record<string, boolean> };
    try {
      res = await api(`/api/pdf-forms/prefill/${cid}`);
    } catch (e) {
      toast.error(tr('Dati del cliente non caricati: {{message}}', { message: (e as Error).message }));
      return;
    }
    setMode(res.mode);
    setValues(res.values || {});
    setCheckboxes(res.checkboxes || {});
    markSaved({ mode: res.mode, values: res.values || {}, checkboxes: res.checkboxes || {} });
    toast.success(tr('Dati caricati dal database cliente.'));
  };

  useEffect(() => {
    const cid = searchParams.get('clientId');
    if (cid) loadFromClient(cid);
  }, []);

  const setV = (k: string, val: string) => {
    setValues((p) => ({ ...p, [k]: val }));
    setErrField((f) => (f?.key === k ? null : f));
  };

  /**
   * Errori dei controlli in inserimento (Fase 22): C.F./P.IVA già in una scheda → "Apri la scheda esistente";
   * POD/PDR già in un'altra scheda → domanda voltura/subentro e nuovo invio con la conferma.
   * Restituisce true se l'operazione va ripetuta con `confermaVoltura`.
   */
  const handleSaveError = async (e: unknown): Promise<boolean> => {
    const data = e instanceof ApiError ? e.data : {};
    const message = (e as Error).message;
    const serverField = typeof data.field === 'string' ? data.field : '';
    const fieldMap: Record<string, string> = {
      codiceFiscale: 'codice_fiscale', partitaIva: 'partita_iva', cfAzienda: 'cf_azienda', rappCf: 'rapp_cf',
      iban: mode === 'business' ? 'iban_aziendale' : 'iban', luce_pod: 'luce_pod', gas_pdr: 'gas_pdr'
    };
    if (data.code === 'UTENZA_ALTRA_SCHEDA') {
      const ok = await confirm({ title: tr('POD/PDR già in un\'altra scheda'), message, confirmLabel: tr('Sì, è una voltura o un subentro') });
      if (ok) return true;
      setErrField(fieldMap[serverField] ? { key: fieldMap[serverField], text: message } : null);
      toast.error(message);
      return false;
    }
    const dupId = Number(data.duplicateClientId) || 0;
    if (dupId) {
      if (await confirm({ title: tr('Cliente già presente'), message, confirmLabel: tr('Apri la scheda esistente') })) {
        allowLeave();
        nav(`/clienti/${dupId}`);
        return false;
      }
    }
    if (fieldMap[serverField]) setErrField({ key: fieldMap[serverField], text: message });
    toast.error(message);
    return false;
  };
  const setC = (k: string, val: boolean) => setCheckboxes((p) => ({ ...p, [k]: val }));

  const validation = useMemo(() => computePdfValidationState(mode, values), [mode, values]);

  const handleParseUploadedPdf = async (file: File | null) => {
    if (!file) return;
    setLoading(true);
    setImported(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api<{
        mode: 'privati' | 'business';
        values: Record<string, string>;
        checkboxes: Record<string, boolean>;
        fieldCount: number;
        matchedClients: ParsedMatch[];
      }>('/api/pdf-forms/parse', { method: 'POST', body: fd });
      setUploadedPdfFile(file);
      setMode(res.mode);
      setValues(res.values || {});
      setCheckboxes(res.checkboxes || {});
      setParsedSummary({ fieldCount: res.fieldCount, matchedClients: res.matchedClients || [] });
      if (res.matchedClients?.length === 1) {
        setSelectedClientId(String(res.matchedClients[0].id));
      }
      toast.success(tr('PDF letto con successo ({{fieldCount}} campi AcroForm rilevati). Controlla i dati e scegli se creare o aggiornare il cliente.', { fieldCount: res.fieldCount }));
    } catch (e) {
      toast.error(tr('PDF non letto: {{message}}', { message: (e as Error).message }));
    } finally {
      setLoading(false);
    }
  };

  const handleImportPdfToDb = async (targetClientId: number | null, confermaVoltura = false): Promise<void> => {
    setLoading(true);
    setErrField(null);
    let retry = false;
    try {
      const fd = new FormData();
      if (uploadedPdfFile) fd.append('file', uploadedPdfFile);
      fd.append(
        'payload',
        JSON.stringify({
          mode,
          values,
          checkboxes,
          targetClientId,
          attachPdf: true,
          confermaVoltura
        })
      );
      const res = await api<{ created: boolean; client: { id: number; displayName: string }; supplyPoints: Array<{ id: number }> }>(
        '/api/pdf-forms/import',
        { method: 'POST', body: fd }
      );
      setSelectedClientId(String(res.client.id));
      markSaved();
      await loadClientsList();
      setImported({
        clientId: res.client.id,
        text: res.created
          ? tr('Nuovo cliente "{{displayName}}" creato con {{n}} utenze e PDF allegato!', { displayName: res.client.displayName, n: res.supplyPoints.length })
          : tr('Scheda di "{{displayName}}" e {{n}} utenze aggiornate dal PDF!', { displayName: res.client.displayName, n: res.supplyPoints.length })
      });
    } catch (e) {
      retry = await handleSaveError(e);
    } finally {
      setLoading(false);
    }
    if (retry) await handleImportPdfToDb(targetClientId, true);
  };

  const handleComputeCf = async () => {
    let belf = birthBelfiore;
    if (!belf && values.luogo_nascita) {
      const res = await api<{ comune: ComuneHit | null }>(`/api/utils/comuni/by-name?name=${encodeURIComponent(values.luogo_nascita)}`);
      if (res.comune) {
        belf = res.comune.belf;
        setBirthBelfiore(belf);
        if (!values.prov_nascita) setV('prov_nascita', res.comune.prov);
      }
    }
    const sex = checkboxes.sesso_f ? 'F' : checkboxes.sesso_m ? 'M' : '';
    const dateStr =
      values.nascita_gg && values.nascita_mm && values.nascita_aaaa
        ? `${values.nascita_aaaa}-${values.nascita_mm.padStart(2, '0')}-${values.nascita_gg.padStart(2, '0')}`
        : '';
    const cf = computeCF(values.cognome || '', values.nome || '', sex, dateStr, belf);
    if (!cf) {
      toast.error(tr('Per calcolare il CF servono Cognome, Nome, Sesso, Data di nascita (GG/MM/AAAA) e Comune di nascita.'));
      return;
    }
    setV('codice_fiscale', cf);
    toast.success(tr('Codice Fiscale calcolato: {{cf}}', { cf }));
  };

  const handleDecodeCf = async () => {
    const res = validateCF(values.codice_fiscale);
    if (!res.ok || res.empty || !res.yyyy || !res.mm || !res.dd || !res.sex || !res.belf) {
      toast.error(tr('Inserisci prima un Codice Fiscale valido per decodificare i dati anagrafici.'));
      return;
    }
    setBirthBelfiore(res.belf);
    const comRes = await api<{ comune: ComuneHit | null }>(`/api/utils/comuni/by-belfiore/${encodeURIComponent(res.belf)}`);
    setValues((prev) => ({
      ...prev,
      nascita_gg: String(res.dd).padStart(2, '0'),
      nascita_mm: String(res.mm).padStart(2, '0'),
      nascita_aaaa: String(res.yyyy),
      luogo_nascita: comRes.comune?.nome || prev.luogo_nascita || '',
      prov_nascita: comRes.comune?.prov || prev.prov_nascita || ''
    }));
    setCheckboxes((prev) => ({
      ...prev,
      sesso_m: res.sex === 'M',
      sesso_f: res.sex === 'F'
    }));
    toast.success(tr('Decodificati nascita e comune da CF ({{dd}}/{{mm}}/{{yyyy}}, {{sex}}{{v}}).', { dd: res.dd, mm: res.mm, yyyy: res.yyyy, sex: res.sex, v: comRes.comune ? `, ${comRes.comune.nome}` : '' }));
  };

  const generatePdf = async (confermaVoltura = false): Promise<void> => {
    setLoading(true);
    setErrField(null);
    let retry = false;
    try {
      await apiDownloadBlob(
        '/api/pdf-forms/generate',
        {
          method: 'POST',
          body: JSON.stringify({
            mode,
            values,
            checkboxes,
            validFields: validation.validFields,
            invalidFields: validation.invalidFields,
            saveToClientId: saveToDb && selectedClientId ? Number(selectedClientId) : null,
            attachToClient: attachToClient && selectedClientId ? true : false,
            confermaVoltura
          })
        },
        `modulo-${mode}-compilato-v3.pdf`
      );
      markSaved();
      toast.success(
        selectedClientId && saveToDb
          ? tr('PDF editabile v3.0 scaricato e anagrafica + utenze salvate nel database!')
          : tr('PDF editabile v3.0 generato e scaricato!')
      );
    } catch (e) {
      retry = await handleSaveError(e);
    } finally {
      setLoading(false);
    }
    if (retry) await generatePdf(true);
  };

  const rebuildTemplates = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await api('/api/pdf-forms/templates/settings', { method: 'PUT', body: JSON.stringify(tplCfg) });
      toast.success(tr('Modelli PDF rigenerati.'));
    } catch (e2) {
      toast.error(tr('Modelli PDF non rigenerati: {{message}}', { message: (e2 as Error).message }));
    } finally {
      setLoading(false);
    }
  };

  const isFieldValid = (k: string): boolean => !validation.invalidFields[k];

  const VInput = ({
    k, label, mono = false, upper = false, span = '', maxLength
  }: { k: string; label: string; mono?: boolean; upper?: boolean; span?: string; maxLength?: number }) => {
    const val = values[k] || '';
    const ok = isFieldValid(k);
    const hasValidationFeedback = Boolean(validation.validFields[k] || validation.invalidFields[k]);
    return (
      <div className={span}>
        <label className="block font-bold text-slate-600 mb-1 text-xs uppercase">
          {label}
          {hasValidationFeedback && <ValidationBadge value={val} isValid={ok} />}
        </label>
        <input
          value={val}
          maxLength={maxLength}
          onChange={(e) => setV(k, upper ? e.target.value.toUpperCase() : e.target.value)}
          className={`w-full border rounded-lg px-2.5 py-1.5 text-xs ${mono ? 'font-mono' : ''} ${
            errField?.key === k ? 'border-rose-500 bg-rose-50' : hasValidationFeedback ? fieldToneClass(val, ok) : 'border-slate-300'
          }`}
          aria-invalid={errField?.key === k || undefined}
        />
        {errField?.key === k && <p role="alert" className="mt-1 text-xs font-semibold text-rose-700">{errField.text}</p>}
      </div>
    );
  };

  const Chk = ({ k, label }: { k: string; label: string }) => (
    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer">
      <input type="checkbox" checked={Boolean(checkboxes[k])} onChange={(e) => setC(k, e.target.checked)} />
      <span>{label}</span>
    </label>
  );

  const fornPrefix = mode === 'privati' ? 'fornitura' : 'sede_forn';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">{tr('Modello universale AcroForm a 2 pagine A4 con lettura inversa offline, validazione live e sync utenze POD/PDR')}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => apiDownloadBlob(`/api/pdf-forms/templates/${mode}/blank`, {}, `modulo-${mode}-vuoto-v3.pdf`)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <Download className="w-4 h-4" /> {tr('Scarica PDF Vuoto ({{v}})', { v: mode === 'privati' ? tr('Privati') : tr('Aziende') })}
          </button>
          {can(user, 'settings.manage') && (
            <button
              onClick={() => setShowTplAdmin(!showTplAdmin)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              <Settings className="w-4 h-4" /> {tr('Personalizza Template')}
            </button>
          )}
        </div>
      </div>

      {showTplAdmin && can(user, 'settings.manage') && (
        <form onSubmit={rebuildTemplates} className="bg-white rounded-xl border border-slate-300 p-4 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div className="md:col-span-4 font-bold text-sm text-slate-800">{tr('Impostazioni Intestazione & Rigenerazione Template PDF v3.0 (Admin)')}</div>
          <div><label className="block font-bold mb-1">{tr('Nome Agenzia')}</label><input value={tplCfg.agencyName} onChange={(e) => setTplCfg({ ...tplCfg, agencyName: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-2" /></div>
          <div><label className="block font-bold mb-1">{tr('Sottotitolo')}</label><input value={tplCfg.subtitle} onChange={(e) => setTplCfg({ ...tplCfg, subtitle: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-2" /></div>
          <div><label className="block font-bold mb-1">{tr('Versione')}</label><input value={tplCfg.versionLabel} onChange={(e) => setTplCfg({ ...tplCfg, versionLabel: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-2" /></div>
          <div><label className="block font-bold mb-1">{tr('Nota Piè di Pagina')}</label><input value={tplCfg.defaultFooterNote} onChange={(e) => setTplCfg({ ...tplCfg, defaultFooterNote: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-2" /></div>
          <div className="md:col-span-4 flex justify-end">
            <button type="submit" disabled={loading} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-800 text-white font-bold cursor-pointer">
              <RefreshCw className="w-4 h-4" /> {tr('Salva & Rigenera Entrambi i PDF')}
            </button>
          </div>
        </form>
      )}

      {imported && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
          <span>{imported.text}</span>
          <Link to={`/clienti/${imported.clientId}`} className="underline font-bold text-emerald-900">
            {tr('Apri Scheda Cliente →')}
          </Link>
        </div>
      )}

      {/* Lettura Inversa da PDF compilato offline */}
      <div className="bg-sky-50/70 rounded-xl border border-sky-200 p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-extrabold text-sm text-sky-950 flex items-center gap-1.5">
              <FileUp className="w-4 h-4 text-sky-800" />
              {tr('Importa da Modulo PDF Universale v3.0 Compilato Offline')}
            </div>
            <p className="text-xs text-sky-900/80">
              {tr('Carica un PDF v3.0 compilato dal cliente o da un collega in Adobe/Edge: i campi e le spunte vengono estratti nel form sottostante per creare o aggiornare la scheda DB.')}
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 text-white font-bold cursor-pointer shrink-0">
            <FileUp className="w-4 h-4" />
            {uploadedPdfFile ? tr('Sostituisci ({{name}})', { name: uploadedPdfFile.name }) : tr('Carica PDF Compilato')}
            <input
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={(e) => handleParseUploadedPdf(e.target.files?.[0] || null)}
            />
          </label>
        </div>

        {parsedSummary && (
          <div className="bg-white rounded-lg border border-sky-200 p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="font-bold text-slate-800">
                {tr('Rilevati')} <span className="text-sky-800">{parsedSummary.fieldCount}</span> {tr('campi · Modalità:')} <span className="uppercase">{mode}</span>
              </div>
              {parsedSummary.matchedClients.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-semibold text-amber-800">{tr('Possibili clienti già in DB:')}</span>
                  {parsedSummary.matchedClients.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedClientId(String(m.id))}
                      className={`px-2 py-0.5 rounded border cursor-pointer ${
                        String(m.id) === selectedClientId
                          ? 'bg-sky-800 text-white border-sky-800'
                          : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                      }`}
                    >
                      {m.displayName} ({m.reason})
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500">{tr('Nessun cliente duplicato rilevato in anagrafica.')}</div>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => handleImportPdfToDb(null)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer"
              >
                <UserPlus className="w-4 h-4" /> {tr('Crea Nuovo Cliente & Utenze')}
              </button>
              {selectedClientId && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleImportPdfToDb(Number(selectedClientId))}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-bold cursor-pointer"
                >
                  <Save className="w-4 h-4" /> {tr('Aggiorna Cliente Selezionato')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Warning banner live validation issues */}
      {validation.issues.length > 0 && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs space-y-1">
          <div className="font-bold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-rose-700" />
            {validation.issues.length === 1 ? tr('Attenzione: un campo con formato non valido') : tr('Attenzione: {{n}} campi con formato non valido', { n: validation.issues.length })}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {validation.issues.map((iss) => (
              <span key={iss.field}>• <strong>{msg(iss.label)}:</strong> {msg(iss.message)}</span>
            ))}
          </div>
        </div>
      )}

      {/* Top Controls: Switch Privati / Aziende + Carica da DB */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex rounded-lg bg-slate-100 p-1">
          <button
            onClick={() => setMode('privati')}
            className={`px-4 py-2 rounded-md text-xs font-extrabold cursor-pointer ${mode === 'privati' ? 'bg-sky-800 text-white shadow' : 'text-slate-600'}`}
          >
            {tr('MODULO PRIVATI')}
          </button>
          <button
            onClick={() => setMode('business')}
            className={`px-4 py-2 rounded-md text-xs font-extrabold cursor-pointer ${mode === 'business' ? 'bg-orange-700 text-white shadow' : 'text-slate-600'}`}
          >
            {tr('MODULO AZIENDE & CONDOMINI')}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 max-w-xl">
          <select
            value={selectedClientId}
            onChange={(e) => {
              const cid = e.target.value;
              setSelectedClientId(cid);
              if (cid && !parsedSummary) loadFromClient(cid);
            }}
            className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-xs"
          >
            <option value="">{tr('— Seleziona cliente dal DB per precompilare o aggiornare —')}</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.displayName} ({c.clientType})</option>)}
          </select>
        </div>
      </div>

      {/* Form Editor */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <VInput k="fornitore_destinazione" label={tr('Fornitore Destinazione')} upper />
          <VInput k="offerta_tariffa" label={tr('Offerta / CTE Scelta')} />
          <VInput k="codice_agente" label={tr('Codice Agente P.IVA / Canale')} upper />
          <div className="flex flex-col justify-end gap-1.5">
            <div className="flex gap-3"><Chk k="fornitura_luce" label={tr('Luce')} /><Chk k="fornitura_gas" label={tr('Gas')} /></div>
            <div className="flex gap-3"><Chk k="op_switch" label={tr('Switch')} /><Chk k="op_voltura" label={tr('Voltura')} /><Chk k="op_subentro" label={tr('Subentro')} /></div>
          </div>
        </div>

        {mode === 'privati' ? (
          <div className="space-y-4 border-t pt-4">
            <h4 className="font-extrabold text-xs text-sky-900 uppercase">{tr('Sezione Privati (Pag. 1 + Estensione Pag. 2)')}</h4>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <VInput k="cognome" label={tr('Cognome')} upper />
              <VInput k="nome" label={tr('Nome')} upper />
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-600 text-xs uppercase">
                    {tr('Codice Fiscale')}
                    {(validation.validFields.codice_fiscale || validation.invalidFields.codice_fiscale) && (
                      <ValidationBadge value={values.codice_fiscale} isValid={isFieldValid('codice_fiscale')} />
                    )}
                  </label>
                  <div className="flex gap-1">
                    <button type="button" onClick={handleComputeCf} className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 font-bold text-xs hover:bg-sky-100 cursor-pointer"><Calculator className="w-3 h-3" /> {tr('Calcola')}</button>
                    <button type="button" onClick={handleDecodeCf} className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-bold text-xs hover:bg-amber-100 cursor-pointer"><Sparkles className="w-3 h-3" /> {tr('Decodifica')}</button>
                  </div>
                </div>
                <input
                  value={values.codice_fiscale || ''}
                  onChange={(e) => setV('codice_fiscale', e.target.value.toUpperCase())}
                  className={`w-full border rounded-lg px-2.5 py-1.5 text-xs font-mono ${errField?.key === 'codice_fiscale' ? 'border-rose-500 bg-rose-50' : fieldToneClass(values.codice_fiscale, isFieldValid('codice_fiscale'))}`}
                  aria-invalid={errField?.key === 'codice_fiscale' || undefined}
                />
                {errField?.key === 'codice_fiscale' && <p role="alert" className="mt-1 text-xs font-semibold text-rose-700">{errField.text}</p>}
              </div>
              <div className="flex items-end gap-3 pb-1"><Chk k="sesso_m" label="M" /><Chk k="sesso_f" label="F" /></div>

              <div>
                <label className="block font-bold text-slate-600 mb-1 text-xs uppercase">{tr('Data Nascita (GG / MM / AAAA)')}</label>
                <div className="flex gap-1">
                  <input maxLength={2} placeholder="GG" value={values.nascita_gg || ''} onChange={(e) => setV('nascita_gg', e.target.value)} className="w-12 border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-center font-mono" />
                  <input maxLength={2} placeholder="MM" value={values.nascita_mm || ''} onChange={(e) => setV('nascita_mm', e.target.value)} className="w-12 border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-center font-mono" />
                  <input maxLength={4} placeholder="AAAA" value={values.nascita_aaaa || ''} onChange={(e) => setV('nascita_aaaa', e.target.value)} className="flex-1 border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-center font-mono" />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1 text-xs uppercase">{tr('Comune Nascita')}</label>
                <ComuneAutocomplete
                  value={values.luogo_nascita || ''}
                  onChange={(v) => { setV('luogo_nascita', v); setBirthBelfiore(''); }}
                  onSelect={(c) => {
                    setBirthBelfiore(c.belf);
                    setValues((p) => ({ ...p, luogo_nascita: c.nome, prov_nascita: c.prov }));
                  }}
                />
              </div>
              <VInput k="prov_nascita" label={tr('Prov. Nascita')} upper maxLength={2} />
              <VInput k="email" label={tr('E-mail')} />
              <VInput k="cellulare" label={tr('Cellulare (QC/OTP)')} />
              <VInput k="num_documento" label={tr('N° Documento')} mono upper />
              <VInput k="emesso_da" label={tr('Emesso Da')} />
              <VInput k="cittadinanza" label={tr('Cittadinanza')} upper />
              <VInput k="permesso_soggiorno_num" label={tr('Permesso Soggiorno')} upper />
              <VInput k="residenza_via" label={tr('Indirizzo Residenza')} upper span="md:col-span-2" />
              <VInput k="residenza_civ" label={tr('Civico')} />
              <VInput k="residenza_cap" label="CAP" mono maxLength={5} />
              <div>
                <label className="block font-bold text-slate-600 mb-1 text-xs uppercase">{tr('Comune Residenza')}</label>
                <ComuneAutocomplete
                  value={values.residenza_comune || ''}
                  onChange={(v) => setV('residenza_comune', v)}
                  onSelect={(c) => setValues((p) => ({ ...p, residenza_comune: c.nome, residenza_prov: c.prov }))}
                />
              </div>
              <VInput k="residenza_prov" label={tr('Prov.')} upper maxLength={2} />
              <VInput k="iban" label="IBAN" mono upper span="md:col-span-2" />
            </div>
            <div className="flex flex-wrap gap-4 pt-1">
              <Chk k="doc_ci" label={tr('C.I. / CIE')} /><Chk k="doc_patente" label={tr('Patente')} /><Chk k="doc_passaporto" label={tr('Passaporto')} />
              <Chk k="tessera_sanitaria_si" label={tr('Tessera Sanitaria')} />
              <Chk k="vulnerabile_si" label={tr('Cliente vulnerabile')} />
              <Chk k="bonus_sociale_si" label={tr('Bonus Sociale')} />
              <Chk k="delegato_si" label={tr('Delegato Over 80 / Tutore')} />
            </div>
          </div>
        ) : (
          <div className="space-y-4 border-t pt-4">
            <h4 className="font-extrabold text-xs text-orange-800 uppercase">{tr('Sezione Aziende & Condomini (Pag. 1 + Estensione Pag. 2)')}</h4>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <VInput k="ragione_sociale" label={tr('Ragione Sociale / Condominio')} upper span="md:col-span-2" />
              <VInput k="partita_iva" label={tr('Partita IVA')} mono maxLength={11} />
              <VInput k="cf_azienda" label={tr('Codice Fiscale Azienda')} mono upper />
              <VInput k="codice_ateco" label={tr('Codice ATECO')} />
              <VInput k="codice_sdi" label={tr('Codice SDI')} mono upper maxLength={7} />
              <VInput k="pec_aziendale" label={tr('PEC Aziendale')} />
              <VInput k="email_amm" label={tr('Email Amministrazione')} />
              <VInput k="rapp_cognome" label={tr('Cognome Leg. Rapp.')} upper />
              <VInput k="rapp_nome" label={tr('Nome Leg. Rapp.')} upper />
              <VInput k="rapp_cf" label={tr('CF Leg. Rapp.')} mono upper />
              <VInput k="rapp_cellulare" label={tr('Cellulare Leg. Rapp.')} />
              <VInput k="sede_legale_via" label={tr('Sede Legale (Via)')} upper span="md:col-span-2" />
              <VInput k="sede_legale_cap" label="CAP" mono maxLength={5} />
              <div>
                <label className="block font-bold text-slate-600 mb-1 text-xs uppercase">{tr('Comune Sede')}</label>
                <ComuneAutocomplete
                  value={values.sede_legale_comune || ''}
                  onChange={(v) => setV('sede_legale_comune', v)}
                  onSelect={(c) => setValues((p) => ({ ...p, sede_legale_comune: c.nome, sede_legale_prov: c.prov }))}
                />
              </div>
              <VInput k="sede_legale_prov" label={tr('Prov. Sede')} upper maxLength={2} />
              <VInput k="iban_aziendale" label={tr('IBAN Aziendale')} mono upper span="md:col-span-2" />
              <VInput k="rea_number" label={tr('REA / CCIAA')} upper />
              <VInput k="studio_amm_nome" label={tr('Studio Amm. (se Condominio)')} upper />
            </div>
            <div className="flex flex-wrap gap-4 pt-1">
              <Chk k="timbro_disponibile" label={tr('Timbro Disponibile')} />
              <Chk k="referente_in_visura" label={tr('Referente in Visura')} />
              <Chk k="accise_si" label={tr('Accise Agevolate')} />
              <Chk k="iva_agevolata" label={tr('IVA 10% Agevolata')} />
              <Chk k="condominio_con_amm" label={tr('Condominio con Amministratore')} />
            </div>
          </div>
        )}

        <div className="border-t pt-4 grid grid-cols-1 md:grid-cols-4 gap-3">
          <VInput k="luce_pod" label={tr('Codice POD (Luce)')} mono upper />
          <VInput k="luce_fornitore_uscente" label={tr('Fornitore Uscente Luce')} />
          <VInput k="luce_consumo_annuo" label={tr('Consumo Luce (kWh/anno)')} />
          <VInput k="gas_pdr" label={tr('Codice PDR (Gas)')} mono maxLength={14} />
          <VInput k="gas_fornitore_uscente" label={tr('Fornitore Uscente Gas')} />
          <VInput k="gas_consumo_annuo" label={tr('Consumo Gas (Smc/anno)')} />
          {mode === 'privati' ? (
            <VInput k="gas_remi" label={tr('Codice REMI Gas')} mono upper />
          ) : (
            <VInput k="gas_distributore_remi" label={tr('Distributore / REMI Gas')} upper />
          )}
          <VInput k="gas_profilo_prelievo" label={tr('Profilo Prelievo Gas (4 car.)')} mono upper maxLength={4} />
          <div>
            <label className="block font-bold text-slate-600 mb-1 text-xs uppercase">{tr('Comune Fornitura')}</label>
            <ComuneAutocomplete
              value={values[`${fornPrefix}_comune`] || ''}
              onChange={(v) => setV(`${fornPrefix}_comune`, v)}
              onSelect={(c) => setValues((p) => ({ ...p, [`${fornPrefix}_comune`]: c.nome, [`${fornPrefix}_prov`]: c.prov }))}
            />
          </div>
          <VInput k={`${fornPrefix}_cap`} label={tr('CAP Fornitura')} mono maxLength={5} />
          <VInput k={`${fornPrefix}_prov`} label={tr('Prov. Fornitura')} upper maxLength={2} />
          <VInput k="fascia_oraria_qc" label={tr('Fascia Oraria Quality Call')} />
          <VInput k="firma_luogo_data" label={tr('Luogo e Data Firma')} />
          <div className="md:col-span-3 flex items-end gap-4 pb-1 flex-wrap">
            <Chk k="contatto_appuntamento" label={tr('Appuntamento')} />
            <Chk k="contatto_porta" label={tr('Porta a Porta')} />
            <Chk k="consenso_privacy" label={tr('Consenso Privacy')} />
          </div>
        </div>

        <div className="border-t pt-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap gap-4 text-xs">
            {selectedClientId && (
              <>
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={saveToDb} onChange={(e) => setSaveToDb(e.target.checked)} />
                  <Save className="w-3.5 h-3.5" /> {tr('Aggiorna scheda cliente e utenze nel DB')}
                </label>
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={attachToClient} onChange={(e) => setAttachToClient(e.target.checked)} />
                  {tr('Salva copia nei Media allegati del cliente')}
                </label>
              </>
            )}
          </div>

          <button
            onClick={() => generatePdf()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-sky-800 hover:bg-sky-900 text-white text-xs font-extrabold cursor-pointer"
          >
            <FileCheck2 className="w-4 h-4" />
            {loading ? tr('Generazione PDF...') : tr('Genera & Scarica PDF Editabile v3.0')}
          </button>
        </div>
      </div>
    </div>
  );
}
