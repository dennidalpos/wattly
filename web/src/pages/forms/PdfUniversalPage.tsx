import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Download, FileCheck2, FileUp, Save, UserPlus } from 'lucide-react';
import { missingDataForm } from '@shared/missing-data';
import { computeCF, computePdfValidationState, validateCF } from '@shared/validators';
import { api, apiDownloadBlob, ApiError } from '../../api/client';
import { HubHeader } from '../../components/layout/TabHub';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { missingLabels, useConfirmMissing } from '../../components/records/useConfirmMissing';
import { clientTypeLabel } from '../../components/records/StatusBadge';
import { AddressSearch } from '../../components/address/AddressSearch';
import { DistributorSelect } from '../../components/records/DistributorSelect';
import { ComuneAutocomplete, type ComuneHit } from '../../components/address/ComuneAutocomplete';
import { fieldToneClass, ValidationBadge } from '../../components/records/ValidationBadge';
import { Checkbox, choiceClass, Button, buttonClass, Field, fieldErrorClass, Input, Notice, Select, useAllowLeave, useConfirmLeave, useFormSnapshot, useToast, CardHeader, cardClass } from '../../components/ui';
import { EXAMPLE } from '../../lib/examples';
import { useDownload } from '../../components/files/useDownload';
import { tr } from '../../i18n';
import { countSupplies } from '../../lib/format';


interface ParsedMatch {
  id: number;
  displayName: string;
  clientType: string;
  reason: string;
}

/** Caselle del modulo che si escludono: spuntarne una toglie le altre. */
const EXCLUSIVE = [
  ['sesso_m', 'sesso_f'],
  ['doc_ci', 'doc_patente', 'doc_passaporto'],
  ['op_switch', 'op_voltura', 'op_subentro'],
  ['contatto_appuntamento', 'contatto_porta', 'contatto_cliente'],
  ['accise_si', 'accise_no'],
  ['iva_ordinaria', 'iva_agevolata', 'iva_esente'],
  ['condominio_con_amm', 'condominio_senza_amm'],
  ['pag_sdd', 'pag_bollettino'],
  ['cc_stesso_cliente', 'cc_diverso', 'cc_cointestato'],
  ['cc_azienda_societa', 'cc_ditta_pf', 'cc_diverso', 'cc_cointestato']
];

/** Caselle «Modalità contatto» del modulo, con il valore che hanno sulla scheda cliente: nello stesso ordine in cui le legge il server. */
const CONTACT_BOXES = [
  ['contatto_appuntamento', 'APPUNTAMENTO', tr('Appuntamento')],
  ['contatto_porta', 'PORTA_A_PORTA', tr('Porta a porta')],
  ['contatto_cliente', 'CONTATTO_CLIENTE', tr('Contatto cliente')]
];

/** Esempi nei campi del modulo (nomi dei campi del PDF). */
const FORM_EXAMPLE: Record<string, string> = {
  fornitore_destinazione: EXAMPLE.fornitore, offerta_tariffa: EXAMPLE.offerta, codice_agente: EXAMPLE.agente, cognome: EXAMPLE.cognome, nome: EXAMPLE.nome,
  prov_nascita: EXAMPLE.provincia, email: EXAMPLE.email, cellulare: EXAMPLE.cellulare, num_documento: EXAMPLE.documento, emesso_da: EXAMPLE.emessoDa,
  cittadinanza: EXAMPLE.cittadinanza, permesso_soggiorno_num: EXAMPLE.permesso, residenza_via: EXAMPLE.via, residenza_civ: EXAMPLE.civico, residenza_cap: EXAMPLE.cap,
  residenza_prov: EXAMPLE.provincia, iban: EXAMPLE.iban, ragione_sociale: EXAMPLE.ragioneSociale, partita_iva: EXAMPLE.partitaIva, cf_azienda: EXAMPLE.cfAzienda,
  codice_ateco: EXAMPLE.ateco, codice_sdi: EXAMPLE.sdi, pec_aziendale: EXAMPLE.pec, email_amm: EXAMPLE.email, rapp_cognome: EXAMPLE.cognome, rapp_nome: EXAMPLE.nome,
  rapp_cf: EXAMPLE.rappCf, rapp_cellulare: EXAMPLE.cellulare, rapp_res_via: EXAMPLE.via, rapp_res_civ: EXAMPLE.civico, rapp_res_cap: EXAMPLE.cap, rapp_res_prov: EXAMPLE.provincia,
  sede_legale_via: EXAMPLE.via, sede_legale_cap: EXAMPLE.cap, sede_legale_prov: EXAMPLE.provincia, iban_aziendale: EXAMPLE.iban, rea_number: EXAMPLE.rea, studio_amm_nome: EXAMPLE.studio,
  luce_pod: EXAMPLE.pod, luce_fornitore_uscente: EXAMPLE.fornitore, luce_consumo_annuo: EXAMPLE.consumoLuce, gas_pdr: EXAMPLE.pdr, gas_fornitore_uscente: EXAMPLE.fornitore,
  gas_consumo_annuo: EXAMPLE.consumoGas, gas_remi: EXAMPLE.remi, gas_distributore_remi: EXAMPLE.distributore, gas_profilo_prelievo: EXAMPLE.profilo,
  fornitura_via: EXAMPLE.via, fornitura_civ: EXAMPLE.civico, fornitura_cap: EXAMPLE.cap, fornitura_prov: EXAMPLE.provincia,
  sede_forn_via: EXAMPLE.via, sede_forn_civ: EXAMPLE.civico, sede_forn_cap: EXAMPLE.cap, sede_forn_prov: EXAMPLE.provincia,
  fascia_oraria_qc: EXAMPLE.fascia, firma_luogo_data: EXAMPLE.luogoData
};

/** Colori dei tre moduli, gli stessi dei PDF. */
const AUDIENCE = {
  privati: { label: tr('Privati'), choice: 'bg-privati-soft border-privati text-privati', card: 'border-privati', head: 'bg-privati-soft text-privati border-privati', title: 'text-privati' },
  condomini: { label: tr('Condomini'), choice: 'bg-condomini-soft border-condomini text-condomini', card: 'border-condomini', head: 'bg-condomini-soft text-condomini border-condomini', title: 'text-condomini' },
  business: { label: tr('Aziende / P.IVA'), choice: 'bg-aziende-soft border-aziende text-aziende', card: 'border-aziende', head: 'bg-aziende-soft text-aziende border-aziende', title: 'text-aziende' }
};

type Form = { mode: 'privati' | 'condomini' | 'business'; values: Record<string, string>; checkboxes: Record<string, boolean> };
const PLACE_PARTS = ['via', 'civ', 'cap', 'comune', 'prov'];
/** Nomi dei campi dell'indirizzo di fornitura e della casella "uguale alla residenza / sede legale" nei due moduli. */
const placeOf = (mode: Form['mode']) => mode === 'privati'
  ? { supply: 'fornitura', main: 'residenza', same: 'fornitura_uguale_res' }
  : { supply: 'sede_forn', main: 'sede_legale', same: 'sede_forn_uguale' };

/** Con "uguale alla residenza" l'indirizzo di fornitura è sempre quello di residenza com'è adesso nel modulo. */
function withSupplyPlace({ mode, values, checkboxes }: Form): Record<string, string> {
  const p = placeOf(mode);
  if (!checkboxes[p.same]) return values;
  return { ...values, ...Object.fromEntries(PLACE_PARTS.map((k) => [`${p.supply}_${k}`, values[`${p.main}_${k}`] || ''])) };
}

/** Modulo letto da un PDF: la casella "uguale" spuntata accanto a un indirizzo diverso non vale, conta l'indirizzo scritto. */
function readCheckboxes({ mode, values, checkboxes }: Form): Record<string, boolean> {
  const p = placeOf(mode);
  const norm = (v?: string) => (v || '').trim().toUpperCase();
  const written = values[`${p.supply}_via`] || values[`${p.supply}_comune`];
  const differs = ['via', 'civ', 'comune'].some((k) => norm(values[`${p.supply}_${k}`]) !== norm(values[`${p.main}_${k}`]));
  return checkboxes[p.same] && written && differs ? { ...checkboxes, [p.same]: false } : checkboxes;
}

/** Scheda raccolta dati: compilazione, lettura da un PDF già compilato, creazione o aggiornamento del cliente. */
export function PdfUniversalPage() {
  const nav = useNavigate();
  const location = useLocation();
  const confirm = useConfirm();
  const confirmMissing = useConfirmMissing();
  const [searchParams, setSearchParams] = useSearchParams();
  /** Cliente e pratica dell'indirizzo con cui la pagina è stata aperta: la pratica vale solo per quel cliente */
  const [opened] = useState({ clientId: searchParams.get('clientId') || '', pratica: searchParams.get('pratica') });
  /** Campo del modulo segnalato dal server (Fase 22): l'errore compare anche sotto quel campo. */
  const [errField, setErrField] = useState<{ key: string; text: string } | null>(null);
  const [mode, setMode] = useState<'privati' | 'condomini' | 'business'>('privati');
  const [clients, setClients] = useState<Array<{ id: number; displayName: string; clientType: string }>>([]);
  const [clientsError, setClientsError] = useState('');
  /** Pratica per cui si compila il modulo: tipo di contatto ed esecuzione anticipata sono i suoi */
  const [contractId, setContractId] = useState<string | null>(null);
  const [selectedClientId, setSelectedClientId] = useState(opened.clientId);
  // L'indirizzo segue il cliente scelto: passando alla PDA, o tornando indietro, resta lui
  useEffect(() => {
    setSearchParams({ modulo: 'scheda', ...(selectedClientId ? { clientId: selectedClientId } : {}), ...(selectedClientId === opened.clientId && opened.pratica ? { pratica: opened.pratica } : {}) }, { replace: true });
  }, [selectedClientId]); // eslint-disable-line react-hooks/exhaustive-deps -- solo quando cambia il cliente
  const [values, setValues] = useState<Record<string, string>>({});
  const [checkboxes, setCheckboxes] = useState<Record<string, boolean>>({});
  const [saveToDb, setSaveToDb] = useState(true);
  const [attachToClient, setAttachToClient] = useState(true);
  const [loading, setLoading] = useState(false);
  const toast = useToast();
  const download = useDownload();
  /** Codice catastale del comune di nascita, valido finché il modulo ha quel comune */
  const [birthCode, setBirthCode] = useState({ place: '', belf: '' });

  // Inverse PDF import state
  const [uploadedPdfFile, setUploadedPdfFile] = useState<File | null>(null);
  const [parsedSummary, setParsedSummary] = useState<{ fieldCount: number; matchedClients: ParsedMatch[] } | null>(null);
  /** Esito dell'import: resta in pagina perché contiene il link alla scheda; gli altri esiti sono notifiche. */
  const [imported, setImported] = useState<{ clientId: number; text: string } | null>(null);
  /** Scheda del cliente scelto per l'aggiornamento, da confrontare con il modulo caricato. */
  const [target, setTarget] = useState<{ id: number; modalitaContatto: string | null; rinunciaRipensamento: boolean } | null>(null);
  /** Dati per cui l'agente vuole quelli del modulo: senza una scelta la scheda resta com'è. */
  const [fromForm, setFromForm] = useState({ contatto: false, esecuzione: false });
  const [targetTick, setTargetTick] = useState(0);

  useEffect(() => {
    setTarget(null);
    setFromForm({ contatto: false, esecuzione: false });
    if (!selectedClientId) return;
    let stale = false;
    // Se non si legge non si confronta: l'importazione lascia comunque i valori della scheda
    api<{ client: NonNullable<typeof target> }>(`/api/clients/${selectedClientId}`).then((r) => { if (!stale) setTarget(r.client); }).catch(() => {});
    return () => { stale = true; };
  }, [selectedClientId, parsedSummary, imported, targetTick]);

  // Admin template settings

  // D14: dati del modulo diversi dall'ultimo caricamento/salvataggio (scheda cliente, import PDF o PDF generato).
  const { markSaved } = useFormSnapshot('scheda-raccolta-dati', { mode, values, checkboxes }, { scope: '/pratiche/moduli?modulo=scheda' });
  const allowLeave = useAllowLeave();
  const confirmLeave = useConfirmLeave();

  const loadClientsList = async () => {
    try {
      const res = await api<{ clients: Array<{ id: number; displayName: string; clientType: string }> }>('/api/clients');
      setClients(res.clients);
      setClientsError('');
    } catch (e) {
      setClientsError((e as Error).message);
    }
  };

  useEffect(() => {
    void loadClientsList();
  }, []);

  /** Ultimo caricamento chiesto (scheda o PDF): le risposte più vecchie si scartano. */
  const loadSeq = useRef(0);
  const importStarted = useRef(false);

  const loadFromClient = async (cid: string) => {
    if (!cid) return;
    const seq = ++loadSeq.current;
    setSelectedClientId(cid);
    setParsedSummary(null);
    setImported(null);
    const pratica = cid === opened.clientId ? opened.pratica : null;
    let res: { mode: 'privati' | 'condomini' | 'business'; values: Record<string, string>; checkboxes: Record<string, boolean> };
    try {
      res = await api(`/api/pdf-forms/prefill/${cid}${pratica ? `?contractId=${encodeURIComponent(pratica)}` : ''}`);
    } catch (e) {
      if (seq !== loadSeq.current) return;
      // Senza i suoi dati il modulo mostrerebbe ancora quelli di prima: il cliente non resta scelto
      setSelectedClientId('');
      setContractId(null);
      toast.error(tr('Dati del cliente non caricati: {{message}}', { message: (e as Error).message }));
      return;
    }
    if (seq !== loadSeq.current) return;
    setContractId(pratica);
    setMode(res.mode);
    setValues(res.values || {});
    setCheckboxes(res.checkboxes || {});
    markSaved({ mode: res.mode, values: res.values || {}, checkboxes: res.checkboxes || {} });
    toast.success(tr('Dati caricati dalla scheda cliente.'));
  };

  useEffect(() => {
    const file = (location.state as { importPdfFile?: File } | null)?.importPdfFile;
    if (file && !importStarted.current) {
      importStarted.current = true;
      // Rimuove il file dallo state della cronologia così ricaricando la pagina non viene riletto.
      setSearchParams({ modulo: 'scheda' }, { replace: true, state: null });
      void handleParseUploadedPdf(file);
      return;
    }
    if (opened.clientId) void loadFromClient(opened.clientId);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- solo il cliente o il PDF indicati all'apertura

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
      iban: mode === 'privati' ? 'iban' : 'iban_aziendale', luce_pod: 'luce_pod', gas_pdr: 'gas_pdr'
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
        void nav(`/clienti/${dupId}`);
        return false;
      }
    }
    if (fieldMap[serverField]) setErrField({ key: fieldMap[serverField], text: message });
    toast.error(message);
    return false;
  };
  const setC = (k: string, val: boolean) => setCheckboxes((p) => {
    const others = val ? EXCLUSIVE.filter((g) => g.includes(k)).flat().filter((x) => x !== k) : [];
    return { ...p, ...Object.fromEntries(others.map((x) => [x, false])), [k]: val };
  });

  /** Valori da stampare e salvare: quelli scritti, con l'indirizzo di fornitura già risolto. */
  const formValues = useMemo(() => withSupplyPlace({ mode, values, checkboxes }), [mode, values, checkboxes]);
  const validation = useMemo(() => computePdfValidationState(mode, formValues), [mode, formValues]);

  /** Dati mancanti: si elencano e si va avanti solo su conferma. */
  const missing = () => missingLabels(missingDataForm(mode, formValues, checkboxes));

  const handleParseUploadedPdf = async (file: File | null) => {
    if (!file) return;
    // Un file che non è un PDF risulterebbe letto, con zero campi
    if (!(await file.slice(0, 1024).text().catch(() => '')).includes('%PDF-')) {
      toast.error(tr('PDF non letto: {{message}}', { message: tr('«{{name}}» è rovinato o non è un PDF.', { name: file.name }) }));
      return;
    }
    const seq = ++loadSeq.current;
    setLoading(true);
    setImported(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api<{
        mode: 'privati' | 'condomini' | 'business';
        values: Record<string, string>;
        checkboxes: Record<string, boolean>;
        fieldCount: number;
        matchedClients: ParsedMatch[];
      }>('/api/pdf-forms/parse', { method: 'POST', body: fd });
      if (seq !== loadSeq.current) return;
      setUploadedPdfFile(file);
      setContractId(null);
      setMode(res.mode);
      setValues(res.values || {});
      setCheckboxes(readCheckboxes({ mode: res.mode, values: res.values || {}, checkboxes: res.checkboxes || {} }));
      setParsedSummary({ fieldCount: res.fieldCount, matchedClients: res.matchedClients || [] });
      // Il cliente scelto prima non c'entra con questo PDF: resta scelto solo quello riconosciuto con certezza
      const only = res.matchedClients?.length === 1 ? res.matchedClients[0] : null;
      setSelectedClientId(only && ((res.mode === 'privati' && only.clientType === 'PRIVATE') || (res.mode === 'condomini' && only.clientType === 'CONDOMINIUM') || (res.mode === 'business' && only.clientType === 'BUSINESS')) ? String(only.id) : '');
      toast.success(tr('PDF letto: {{fieldCount}} campi trovati. Controlla i dati e scegli se creare o aggiornare il cliente.', { fieldCount: res.fieldCount }));
    } catch (e) {
      toast.error(tr('PDF non letto: {{message}}', { message: (e as Error).message }));
    } finally {
      setLoading(false);
    }
  };

  const handleImportPdfToDb = async (targetClientId: number | null, confermaVoltura = false): Promise<void> => {
    if (!confermaVoltura && !(await confirmMissing(missing()))) return;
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
          values: formValues,
          checkboxes,
          targetClientId,
          contattoDalModulo: targetClientId === target?.id && fromForm.contatto,
          esecuzioneDalModulo: targetClientId === target?.id && fromForm.esecuzione,
          attachPdf: true,
          confermaVoltura
        })
      );
      const res = await api<{ created: boolean; client: { id: number; displayName: string }; supplyPoints: Array<{ id: number }> }>(
        '/api/pdf-forms/import',
        { method: 'POST', body: fd }
      );
      setSelectedClientId(String(res.client.id));
      markSaved({ mode, values, checkboxes });
      await loadClientsList();
      setImported({
        clientId: res.client.id,
        text: res.created
          ? tr('Cliente "{{displayName}}" creato con {{supplies}} e il PDF allegato.', { displayName: res.client.displayName, supplies: countSupplies(res.supplyPoints.length) })
          : tr('Scheda di "{{displayName}}" e {{supplies}} aggiornate dal PDF.', { displayName: res.client.displayName, supplies: countSupplies(res.supplyPoints.length) })
      });
    } catch (e) {
      retry = await handleSaveError(e);
    } finally {
      setLoading(false);
    }
    if (retry) await handleImportPdfToDb(targetClientId, true);
  };

  const handleComputeCf = async () => {
    let belf = birthCode.place === values.luogo_nascita ? birthCode.belf : '';
    if (!belf && values.luogo_nascita) {
      const res = await api<{ comune: ComuneHit | null }>(`/api/utils/comuni/by-name?name=${encodeURIComponent(values.luogo_nascita)}`);
      if (res.comune) {
        belf = res.comune.belf;
        setBirthCode({ place: values.luogo_nascita, belf });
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
    toast.success(tr('Codice fiscale calcolato: {{cf}}', { cf }));
  };

  const handleDecodeCf = async () => {
    const res = validateCF(values.codice_fiscale);
    if (!res.ok || res.empty || !res.yyyy || !res.mm || !res.dd || !res.sex || !res.belf) {
      toast.error(tr('Inserisci prima un Codice Fiscale valido per decodificare i dati anagrafici.'));
      return;
    }
    const comRes = await api<{ comune: ComuneHit | null }>(`/api/utils/comuni/by-belfiore/${encodeURIComponent(res.belf)}`);
    setBirthCode({ place: comRes.comune?.nome || values.luogo_nascita || '', belf: res.belf });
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
    if (!confermaVoltura && !(await confirmMissing(missing(), { confirmLabel: tr('Genera comunque'), note: tr('Sul modulo questi spazi restano vuoti.') }))) return;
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
            values: formValues,
            checkboxes,
            validFields: validation.validFields,
            invalidFields: validation.invalidFields,
            saveToClientId: saveToDb && selectedClientId ? Number(selectedClientId) : null,
            contractId,
            contattoDalModulo: !contractId && Number(selectedClientId) === target?.id && fromForm.contatto,
            esecuzioneDalModulo: !contractId && Number(selectedClientId) === target?.id && fromForm.esecuzione,
            attachToClient: attachToClient && selectedClientId ? true : false,
            attachClientId: selectedClientId ? Number(selectedClientId) : null,
            confermaVoltura
          })
        },
        `modulo-${mode}-compilato-v3.pdf`
      );
      markSaved({ mode, values, checkboxes });
      if (selectedClientId && saveToDb) setTargetTick((n) => n + 1);
      toast.success(
        selectedClientId && saveToDb
          ? tr('PDF scaricato e scheda cliente aggiornata.')
          : tr('PDF generato e scaricato.')
      );
    } catch (e) {
      retry = await handleSaveError(e);
    } finally {
      setLoading(false);
    }
    if (retry) await generatePdf(true);
  };

  const isFieldValid = (k: string): boolean => !validation.invalidFields[k];

  // Funzione e non componente: definito qui dentro, un componente verrebbe ricreato a ogni lettera e il cursore uscirebbe dal campo
  /** Via con ricerca dell'indirizzo; la sede legale ha via e civico in un campo solo. */
  const street = (prefix: string, label: string) => (
    <Field className="md:col-span-2" label={label}>
      <AddressSearch
        placeholder={EXAMPLE.via}
        disabled={prefix === fornPrefix && sameAsMain}
        value={{ via: formValues[`${prefix}_via`] || '', civico: prefix === 'sede_legale' ? '' : formValues[`${prefix}_civ`] || '', cap: formValues[`${prefix}_cap`] || '', comune: formValues[`${prefix}_comune`] || '', provincia: formValues[`${prefix}_prov`] || '' }}
        onVia={(v) => setV(`${prefix}_via`, v)}
        onPick={(a) => setValues((p) => ({
          ...p, [`${prefix}_cap`]: a.cap, [`${prefix}_comune`]: a.comune, [`${prefix}_prov`]: a.provincia,
          ...(prefix === 'sede_legale' ? { sede_legale_via: [a.via, a.civico].filter(Boolean).join(' ') } : { [`${prefix}_via`]: a.via, [`${prefix}_civ`]: a.civico })
        }))}
      />
    </Field>
  );
  const vInput = ({
    k, label, mono = false, upper = false, span = '', maxLength, disabled = false
  }: { k: string; label: string; mono?: boolean; upper?: boolean; span?: string; maxLength?: number; disabled?: boolean }) => {
    const val = formValues[k] || '';
    const ok = isFieldValid(k);
    const hasValidationFeedback = Boolean(validation.validFields[k] || validation.invalidFields[k]);
    return (
      <Field className={span} error={errField?.key === k && errField.text} label={<>{label}{hasValidationFeedback && <ValidationBadge value={val} isValid={ok} />}</>}>
        <Input
          placeholder={disabled ? undefined : FORM_EXAMPLE[k]}
          value={val}
          maxLength={maxLength}
          disabled={disabled}
          onChange={(e) => setV(k, upper ? e.target.value.toUpperCase() : e.target.value)}
          className={`${mono ? 'font-mono' : ''} ${errField?.key === k ? fieldErrorClass : hasValidationFeedback ? fieldToneClass(val, ok) : ''}`}
        />
      </Field>
    );
  };

  const chk = (k: string, label: string) => (
    <Checkbox key={k} checked={Boolean(checkboxes[k])} onChange={(e) => setC(k, e.target.checked)} className="inline-flex gap-1.5 text-xs font-medium text-slate-800">
      <span>{label}</span>
    </Checkbox>
  );

  // Dati del modulo diversi da quelli della scheda scelta: si mostrano tutti e due
  const differences: Array<{ key: keyof typeof fromForm; title: string; mine: string; theirs: string }> = [];
  if (target && String(target.id) === selectedClientId) {
    const box = CONTACT_BOXES.find(([name]) => checkboxes[name]);
    if (box && target.modalitaContatto && box[1] !== target.modalitaContatto) {
      differences.push({ key: 'contatto', title: tr('Modalità di contatto'), mine: CONTACT_BOXES.find(([, value]) => value === target.modalitaContatto)?.[2] || target.modalitaContatto, theirs: box[2] });
    }
    const early = checkboxes.rinuncia_ripensamento;
    if (early !== undefined && early !== Boolean(target.rinunciaRipensamento)) {
      differences.push({ key: 'esecuzione', title: tr('Richiesta di esecuzione anticipata'), mine: target.rinunciaRipensamento ? tr('Sì') : tr('No'), theirs: early ? tr('Sì') : tr('No') });
    }
  }

  const renderDifferences = () => (
    <Notice tone="warning" role="status" className="space-y-2" title={tr('Il modulo e la scheda del cliente scelto non dicono la stessa cosa')}>
      <p>{tr('Scegli che cosa tenere quando aggiorni il cliente. Senza una scelta la scheda resta com\'è.')}</p>
      {differences.map((d) => (
        <fieldset key={d.key} className="flex flex-wrap gap-x-4 gap-y-1">
          <legend className="font-semibold">{d.title}</legend>
          {[false, true].map((form) => (
            <label key={String(form)} className="tap-link inline-flex items-center gap-1.5 cursor-pointer">
              <input type="radio" name={`tieni-${d.key}`} checked={fromForm[d.key] === form} onChange={() => setFromForm((p) => ({ ...p, [d.key]: form }))} />
              {form ? tr('Usa il modulo: {{valore}}', { valore: d.theirs }) : tr('Tieni la scheda: {{valore}}', { valore: d.mine })}
            </label>
          ))}
        </fieldset>
      ))}
    </Notice>
  );

  const { supply: fornPrefix, same: sameKey } = placeOf(mode);
  const sameAsMain = Boolean(checkboxes[sameKey]);

  const queryClientId = searchParams.get('clientId');
  const queryClientName = queryClientId ? clients.find((c) => String(c.id) === queryClientId)?.displayName : undefined;
  return (
    <div className="space-y-5">
      <Breadcrumbs
        onlyExplicit
        currentLabel={tr('Scheda raccolta dati')}
        fallbackBack={queryClientId ? { path: `/clienti/${queryClientId}`, label: queryClientName || tr('Scheda cliente') } : null}
      />
      <HubHeader actions={(
        <Button onClick={() => download(`/api/pdf-forms/templates/${mode}/blank`, `modulo-${mode}-vuoto-v3.pdf`)}>
          <Download className="w-4 h-4" /> {tr('Scarica PDF vuoto ({{v}})', { v: AUDIENCE[mode].label })}
        </Button>
      )} />

      {imported && (
        <Notice tone="success" role="status" className="flex flex-wrap items-center justify-between gap-2">
          <span>{imported.text}</span>
          <Link to={`/clienti/${imported.clientId}`} className="tap-link underline font-semibold text-emerald-900">
            {tr('Apri la scheda')}
          </Link>
        </Notice>
      )}

      {/* Lettura Inversa da PDF compilato offline */}
      <div className={cardClass}>
        <CardHeader title={tr('Importa un modulo già compilato')} info={tr('Carica un PDF già compilato: i campi riempiono il modulo qui sotto.')} />
        <div className="p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className={buttonClass('primary', 'md', 'shrink-0')}>
              <FileUp className="w-4 h-4" />
              {uploadedPdfFile ? tr('Sostituisci ({{name}})', { name: uploadedPdfFile.name }) : tr('Carica PDF compilato')}
              <input
                type="file"
                accept=".pdf,application/pdf"
                className="sr-only"
                onChange={(e) => { void handleParseUploadedPdf(e.target.files?.[0] || null); e.target.value = ''; }}
              />
            </label>
          </div>

          {parsedSummary && differences.length > 0 && renderDifferences()}

          {parsedSummary && (
            <div className="bg-white rounded-md border border-sky-200 p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="font-semibold text-slate-800">
                  {tr('Rilevati')} <span className="text-brand">{parsedSummary.fieldCount}</span> {tr('campi · Modalità:')} <span className="uppercase">{mode}</span>
                </div>
                {parsedSummary.matchedClients.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-medium text-amber-800">{tr('Clienti che potrebbero essere già in archivio:')}</span>
                    {parsedSummary.matchedClients.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedClientId(String(m.id))}
                        className={`px-2 py-0.5 rounded border cursor-pointer ${
                          String(m.id) === selectedClientId
                            ? 'bg-brand text-white border-brand'
                            : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                        }`}
                      >
                        {m.displayName} ({m.reason})
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-muted">{tr('Nessun cliente uguale in archivio.')}</div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={loading}
                  onClick={() => handleImportPdfToDb(null)}
                  variant="primary"
                >
                  <UserPlus className="w-4 h-4" /> {tr('Crea cliente e forniture')}
                </Button>
                {selectedClientId && (
                  <Button
                    disabled={loading}
                    onClick={() => handleImportPdfToDb(Number(selectedClientId))}
                    variant="secondary"
                  >
                    <Save className="w-4 h-4" /> {tr('Aggiorna il cliente scelto')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Warning banner live validation issues */}
      {validation.issues.length > 0 && (
        <Notice tone="error" role="status" className="space-y-1" title={validation.issues.length === 1 ? tr('Attenzione: un campo con formato non valido') : tr('Attenzione: {{n}} campi con formato non valido', { n: validation.issues.length })}>
          <ul className="list-disc pl-5 space-y-0.5">
            {validation.issues.map((iss) => <li key={iss.field}><strong>{iss.label}:</strong> {iss.message}</li>)}
          </ul>
        </Notice>
      )}

      {/* Top Controls: Switch Privati / Condomini / Aziende + Carica da DB */}
      <div className={`${cardClass} p-4 flex flex-wrap items-center justify-between gap-4`}>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={mode === 'privati'}
            onClick={() => setMode('privati')}
            className={choiceClass(mode === 'privati', AUDIENCE.privati.choice)}
          >
            {tr('Privati')}
          </button>
          <button
            type="button"
            aria-pressed={mode === 'condomini'}
            onClick={() => setMode('condomini')}
            className={choiceClass(mode === 'condomini', AUDIENCE.condomini.choice)}
          >
            {tr('Condomini')}
          </button>
          <button
            type="button"
            aria-pressed={mode === 'business'}
            onClick={() => setMode('business')}
            className={choiceClass(mode === 'business', AUDIENCE.business.choice)}
          >
            {tr('Aziende / P.IVA')}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-full sm:min-w-0 max-w-xl">
          <Select
            aria-label={tr('Cliente')}
            value={selectedClientId}
            onChange={async (e) => {
              const cid = e.target.value;
              // I dati della scheda prendono il posto di quelli scritti nel modulo
              if (cid && !parsedSummary && !(await confirmLeave('scheda-raccolta-dati'))) return;
              setSelectedClientId(cid);
              // Senza cliente non valgono più la pratica di prima e i dati ancora in arrivo
              if (!cid) { loadSeq.current++; setContractId(null); } else if (!parsedSummary) void loadFromClient(cid);
            }}
            className="flex-1 min-w-0"
          >
            <option value="">{tr('Scegli un cliente')}</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.displayName} ({clientTypeLabel(c.clientType)})</option>)}
          </Select>
          {clientsError && (
            <Notice tone="error" className="w-full flex flex-wrap items-center justify-between gap-2">
              <span>{tr('Elenco clienti non caricato: {{message}}', { message: clientsError })}</span>
              <Button size="xs" onClick={() => void loadClientsList()}>{tr('Riprova')}</Button>
            </Notice>
          )}
        </div>
      </div>

      {/* Form Editor */}
      <div className={`${cardClass} ${AUDIENCE[mode].card} overflow-hidden`}>
        <h2 className={`px-5 py-2 border-b font-semibold text-sm ${AUDIENCE[mode].head}`}>{tr('Modulo per: {{chi}}', { chi: AUDIENCE[mode].label })}</h2>
        <div className="p-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          {vInput({ k: 'fornitore_destinazione', label: tr('Nuovo fornitore'), upper: true })}
          {vInput({ k: 'offerta_tariffa', label: tr('Offerta o CTE scelta') })}
          {vInput({ k: 'codice_agente', label: tr('Codice agente o canale'), upper: true })}
          <div className="flex flex-col justify-end gap-1.5">
            <div className="flex gap-3">{chk('fornitura_luce', tr('Luce'))}{chk('fornitura_gas', tr('Gas'))}</div>
            <div className="flex gap-3">{chk('op_switch', tr('Switch'))}{chk('op_voltura', tr('Voltura'))}{chk('op_subentro', tr('Subentro'))}</div>
          </div>
        </div>

        {mode === 'privati' ? (
          <div className="space-y-4 border-t border-line pt-4">
            <h3 className={`font-semibold text-sm ${AUDIENCE[mode].title}`}>{tr('Cliente privato')}</h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              {vInput({ k: 'cognome', label: tr('Cognome'), upper: true })}
              {vInput({ k: 'nome', label: tr('Nome'), upper: true })}
              <div>
                <Field error={errField?.key === 'codice_fiscale' && errField.text} label={<>{tr('Codice fiscale')}{(validation.validFields.codice_fiscale || validation.invalidFields.codice_fiscale) && <ValidationBadge value={values.codice_fiscale} isValid={isFieldValid('codice_fiscale')} />}</>}>
                  <Input
                    placeholder={EXAMPLE.codiceFiscale}
                    value={values.codice_fiscale || ''}
                    onChange={(e) => setV('codice_fiscale', e.target.value.toUpperCase())}
                    className={`font-mono ${errField?.key === 'codice_fiscale' ? fieldErrorClass : fieldToneClass(values.codice_fiscale, isFieldValid('codice_fiscale'))}`}
                  />
                </Field>
                <div className="mt-1 flex gap-3 text-xs">
                  <Button variant="link" onClick={() => handleComputeCf().catch((e) => toast.error((e as Error).message))} title={tr('Calcola dal nome e dai dati di nascita')}>{tr('Calcola')}</Button>
                  <Button variant="link" onClick={() => handleDecodeCf().catch((e) => toast.error((e as Error).message))} title={tr('Ricava data, sesso e comune di nascita dal codice')}>{tr('Ricava i dati di nascita')}</Button>
                </div>
              </div>
              <div className="flex items-start gap-3 md:pt-7">{chk('sesso_m', 'M')}{chk('sesso_f', 'F')}</div>

              <Field label={tr('Data di nascita')}>
                <div className="flex gap-1">
                  <Input aria-label={tr('Giorno')} maxLength={2} placeholder="GG" value={values.nascita_gg || ''} onChange={(e) => setV('nascita_gg', e.target.value)} className="w-12 text-center font-mono" />
                  <Input aria-label={tr('Mese')} maxLength={2} placeholder="MM" value={values.nascita_mm || ''} onChange={(e) => setV('nascita_mm', e.target.value)} className="w-12 text-center font-mono" />
                  <Input aria-label={tr('Anno')} maxLength={4} placeholder="AAAA" value={values.nascita_aaaa || ''} onChange={(e) => setV('nascita_aaaa', e.target.value)} className="flex-1 min-w-0 text-center font-mono" />
                </div>
              </Field>
              <Field label={tr('Comune di nascita')}>
                <ComuneAutocomplete
                  value={values.luogo_nascita || ''}
                  onChange={(v) => setV('luogo_nascita', v)}
                  onSelect={(c) => {
                    setBirthCode({ place: c.nome, belf: c.belf });
                    setValues((p) => ({ ...p, luogo_nascita: c.nome, prov_nascita: c.prov }));
                  }}
                />
              </Field>
              {vInput({ k: 'prov_nascita', label: tr('Prov. di nascita'), upper: true, maxLength: 2 })}
              {vInput({ k: 'email', label: tr('Email') })}
              {vInput({ k: 'cellulare', label: tr('Cellulare (QC/OTP)') })}
              {vInput({ k: 'num_documento', label: tr('N. documento'), mono: true, upper: true })}
              {vInput({ k: 'emesso_da', label: tr('Emesso da') })}
              {vInput({ k: 'cittadinanza', label: tr('Cittadinanza'), upper: true })}
              {vInput({ k: 'permesso_soggiorno_num', label: tr('Permesso di soggiorno'), upper: true })}
              {street('residenza', tr('Indirizzo di residenza'))}
              {vInput({ k: 'residenza_civ', label: tr('Civico') })}
              {vInput({ k: 'residenza_cap', label: 'CAP', mono: true, maxLength: 5 })}
              <Field label={tr('Comune di residenza')}>
                <ComuneAutocomplete
                  value={values.residenza_comune || ''}
                  onChange={(v) => setV('residenza_comune', v)}
                  onSelect={(c) => setValues((p) => ({ ...p, residenza_comune: c.nome, residenza_prov: c.prov }))}
                />
              </Field>
              {vInput({ k: 'residenza_prov', label: tr('Prov.'), upper: true, maxLength: 2 })}
              {vInput({ k: 'iban', label: 'IBAN', mono: true, upper: true, span: 'md:col-span-2' })}
            </div>
            <div className="rounded-md border border-line bg-slate-50/60 p-3 space-y-3">
              <div className="flex flex-wrap gap-4 text-xs">
                <span className="font-semibold text-slate-800">{tr('Pagamento e intestatario C/C:')}</span>
                {chk('pag_sdd', tr('SDD (IBAN)'))}
                {chk('pag_bollettino', tr('Bollettino'))}
                {chk('cc_stesso_cliente', tr('Stesso cliente'))}
                {chk('cc_diverso', tr('Intestatario C/C diverso'))}
                {chk('cc_cointestato', tr('Cointestato'))}
              </div>
              {(checkboxes.cc_diverso || checkboxes.cc_cointestato) && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  {vInput({ k: 'cc_intestatario_nome', label: tr('Nome / Rag. sociale intestatario C/C'), upper: true, span: 'md:col-span-2' })}
                  {vInput({ k: 'cc_intestatario_cf', label: tr('CF intestatario C/C'), mono: true, upper: true })}
                  {vInput({ k: 'cc_intestatario_relazione', label: tr('Relazione / qualifica') })}
                  {checkboxes.cc_diverso && (
                    <>
                      {vInput({ k: 'cc_intestatario_via', label: tr('Via intestatario C/C'), upper: true, span: 'md:col-span-2' })}
                      {vInput({ k: 'cc_intestatario_civ', label: tr('Civico') })}
                      {vInput({ k: 'cc_intestatario_cap', label: 'CAP', mono: true, maxLength: 5 })}
                      {vInput({ k: 'cc_intestatario_comune', label: tr('Comune'), upper: true, span: 'md:col-span-2' })}
                      {vInput({ k: 'cc_intestatario_prov', label: tr('Prov.'), upper: true, maxLength: 2 })}
                      {vInput({ k: 'cc_intestatario_doc_tipo', label: tr('Tipo doc. intestatario C/C'), upper: true })}
                      {vInput({ k: 'cc_intestatario_doc_num', label: tr('N. doc. intestatario C/C'), mono: true, upper: true })}
                      {vInput({ k: 'cc_intestatario_doc_emesso_da', label: tr('Rilasciato da') })}
                      {vInput({ k: 'cc_intestatario_doc_scadenza', label: tr('Scadenza doc.') })}
                    </>
                  )}
                  {checkboxes.cc_cointestato && (
                    <>
                      {vInput({ k: 'cc_secondo_nome', label: tr('2° intestatario C/C'), upper: true, span: 'md:col-span-2' })}
                      {vInput({ k: 'cc_secondo_cf', label: tr('CF 2° intestatario'), mono: true, upper: true, span: 'md:col-span-2' })}
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-4 pt-1">
              {chk('doc_ci', tr('C.I. / CIE'))}{chk('doc_patente', tr('Patente'))}{chk('doc_passaporto', tr('Passaporto'))}
              {chk('tessera_sanitaria_si', tr('Tessera sanitaria'))}
              {chk('vulnerabile_si', tr('Cliente vulnerabile'))}
              {chk('bonus_sociale_si', tr('Bonus sociale'))}
              {chk('delegato_si', tr('Delegato over 80 o tutore'))}
            </div>
          </div>
        ) : mode === 'condomini' ? (
          <div className="space-y-4 border-t border-line pt-4">
            <h3 className={`font-semibold text-sm ${AUDIENCE[mode].title}`}>{tr('Condominio')}</h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              {vInput({ k: 'ragione_sociale', label: tr('Denominazione condominio'), upper: true, span: 'md:col-span-2' })}
              {vInput({ k: 'cf_azienda', label: tr('Codice fiscale condominio'), mono: true, upper: true })}
              {vInput({ k: 'num_unita', label: tr('N. unità immobiliari') })}
              {vInput({ k: 'studio_amm_nome', label: tr('Studio di amministrazione'), upper: true, span: 'md:col-span-2' })}
              {vInput({ k: 'studio_amm_piva', label: tr('P.IVA / CF studio'), mono: true, upper: true })}
              {vInput({ k: 'studio_amm_contatti', label: tr('Contatti studio') })}
              {vInput({ k: 'codice_sdi', label: tr('Codice SDI'), mono: true, upper: true, maxLength: 7 })}
              {vInput({ k: 'pec_aziendale', label: tr('PEC condominio / studio') })}
              {vInput({ k: 'email_amm', label: tr('Email amministrazione') })}
              {vInput({ k: 'tel_aziendale', label: tr('Telefono studio') })}
              {vInput({ k: 'rapp_cognome', label: tr('Cognome amministratore'), upper: true })}
              {vInput({ k: 'rapp_nome', label: tr('Nome amministratore'), upper: true })}
              {vInput({ k: 'rapp_cf', label: tr('CF amministratore'), mono: true, upper: true })}
              {vInput({ k: 'rapp_cellulare', label: tr('Cellulare amministratore') })}
              {street('sede_legale', tr('Indirizzo del condominio (via)'))}
              {vInput({ k: 'sede_legale_cap', label: 'CAP', mono: true, maxLength: 5 })}
              <Field label={tr('Comune del condominio')}>
                <ComuneAutocomplete
                  value={values.sede_legale_comune || ''}
                  onChange={(v) => setV('sede_legale_comune', v)}
                  onSelect={(c) => setValues((p) => ({ ...p, sede_legale_comune: c.nome, sede_legale_prov: c.prov }))}
                />
              </Field>
              {vInput({ k: 'sede_legale_prov', label: tr('Prov.'), upper: true, maxLength: 2 })}
              {vInput({ k: 'iban_aziendale', label: tr('IBAN condominio'), mono: true, upper: true, span: 'md:col-span-2' })}
            </div>
            <div className="rounded-md border border-line bg-slate-50/60 p-3 space-y-3">
              <div className="flex flex-wrap gap-4 text-xs">
                <span className="font-semibold text-slate-800">{tr('Pagamento e intestatario C/C:')}</span>
                {chk('pag_sdd', tr('SDD (IBAN)'))}
                {chk('pag_bollettino', tr('Bollettino'))}
                {chk('cc_azienda_societa', tr('Stesso condominio'))}
                {chk('cc_diverso', tr('Intestatario C/C diverso'))}
                {chk('cc_cointestato', tr('Cointestato'))}
              </div>
              {(checkboxes.cc_diverso || checkboxes.cc_cointestato) && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  {vInput({ k: 'cc_intestatario_nome', label: tr('Nome / Rag. sociale intestatario C/C'), upper: true, span: 'md:col-span-2' })}
                  {vInput({ k: 'cc_intestatario_cf', label: tr('CF / P.IVA intestatario C/C'), mono: true, upper: true })}
                  {vInput({ k: 'cc_intestatario_relazione', label: tr('Relazione / qualifica') })}
                  {checkboxes.cc_cointestato && (
                    <>
                      {vInput({ k: 'cc_secondo_nome', label: tr('2° intestatario C/C'), upper: true, span: 'md:col-span-2' })}
                      {vInput({ k: 'cc_secondo_cf', label: tr('CF 2° intestatario'), mono: true, upper: true, span: 'md:col-span-2' })}
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-4 pt-1">
              {chk('condominio_con_amm', tr('Condominio con amministratore'))}
              {chk('condominio_senza_amm', tr('Condominio senza amministratore'))}
              {chk('accise_si', tr('Accise agevolate'))}
              {chk('iva_agevolata', tr('IVA agevolata al 10%'))}
            </div>
          </div>
        ) : (
          <div className="space-y-4 border-t border-line pt-4">
            <h3 className={`font-semibold text-sm ${AUDIENCE[mode].title}`}>{tr('Azienda / Partita IVA')}</h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              {vInput({ k: 'ragione_sociale', label: tr('Ragione sociale'), upper: true, span: 'md:col-span-2' })}
              {vInput({ k: 'partita_iva', label: tr('Partita IVA'), mono: true, maxLength: 11 })}
              {vInput({ k: 'cf_azienda', label: tr('Codice fiscale azienda'), mono: true, upper: true })}
              {vInput({ k: 'codice_ateco', label: tr('Codice ATECO') })}
              {vInput({ k: 'codice_sdi', label: tr('Codice SDI'), mono: true, upper: true, maxLength: 7 })}
              {vInput({ k: 'pec_aziendale', label: tr('PEC aziendale') })}
              {vInput({ k: 'email_amm', label: tr('Email amministrazione') })}
              {vInput({ k: 'rapp_cognome', label: tr('Cognome leg. rapp.'), upper: true })}
              {vInput({ k: 'rapp_nome', label: tr('Nome leg. rapp.'), upper: true })}
              {vInput({ k: 'rapp_cf', label: tr('CF leg. rapp.'), mono: true, upper: true })}
              {vInput({ k: 'rapp_cellulare', label: tr('Cellulare leg. rapp.') })}
              {street('rapp_res', tr('Residenza del rappresentante: via'))}
              {vInput({ k: 'rapp_res_civ', label: tr('Residenza del rappresentante: civico') })}
              {vInput({ k: 'rapp_res_cap', label: tr('Residenza del rappresentante: CAP'), mono: true, maxLength: 5 })}
              <Field label={tr('Residenza del rappresentante: comune')}>
                <ComuneAutocomplete
                  value={values.rapp_res_comune || ''}
                  onChange={(v) => setV('rapp_res_comune', v)}
                  onSelect={(c) => setValues((p) => ({ ...p, rapp_res_comune: c.nome, rapp_res_prov: c.prov }))}
                />
              </Field>
              {vInput({ k: 'rapp_res_prov', label: tr('Residenza del rappresentante: provincia'), upper: true, maxLength: 2 })}
              {street('sede_legale', tr('Sede legale (via)'))}
              {vInput({ k: 'sede_legale_cap', label: 'CAP', mono: true, maxLength: 5 })}
              <Field label={tr('Comune della sede')}>
                <ComuneAutocomplete
                  value={values.sede_legale_comune || ''}
                  onChange={(v) => setV('sede_legale_comune', v)}
                  onSelect={(c) => setValues((p) => ({ ...p, sede_legale_comune: c.nome, sede_legale_prov: c.prov }))}
                />
              </Field>
              {vInput({ k: 'sede_legale_prov', label: tr('Prov. della sede'), upper: true, maxLength: 2 })}
              {vInput({ k: 'iban_aziendale', label: tr('IBAN aziendale'), mono: true, upper: true, span: 'md:col-span-2' })}
              {vInput({ k: 'rea_number', label: tr('REA / CCIAA'), upper: true })}
            </div>
            <div className="rounded-md border border-line bg-slate-50/60 p-3 space-y-3">
              <div className="flex flex-wrap gap-4 text-xs">
                <span className="font-semibold text-slate-800">{tr('Pagamento e intestatario C/C:')}</span>
                {chk('pag_sdd', tr('SDD (IBAN)'))}
                {chk('pag_bollettino', tr('Bollettino'))}
                {chk('cc_azienda_societa', tr('Società'))}
                {chk('cc_ditta_pf', tr('Titolare ditta ind.'))}
                {chk('cc_diverso', tr('Intestatario C/C diverso'))}
                {chk('cc_cointestato', tr('Cointestato'))}
              </div>
              {(checkboxes.cc_diverso || checkboxes.cc_cointestato) && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  {vInput({ k: 'cc_intestatario_nome', label: tr('Nome / Rag. sociale intestatario C/C'), upper: true, span: 'md:col-span-2' })}
                  {vInput({ k: 'cc_intestatario_cf', label: tr('CF / P.IVA intestatario C/C'), mono: true, upper: true })}
                  {vInput({ k: 'cc_intestatario_relazione', label: tr('Relazione / qualifica') })}
                  {checkboxes.cc_diverso && (
                    <>
                      {vInput({ k: 'cc_intestatario_via', label: tr('Via intestatario C/C'), upper: true, span: 'md:col-span-2' })}
                      {vInput({ k: 'cc_intestatario_civ', label: tr('Civico') })}
                      {vInput({ k: 'cc_intestatario_cap', label: 'CAP', mono: true, maxLength: 5 })}
                      {vInput({ k: 'cc_intestatario_comune', label: tr('Comune'), upper: true, span: 'md:col-span-2' })}
                      {vInput({ k: 'cc_intestatario_prov', label: tr('Prov.'), upper: true, maxLength: 2 })}
                      {vInput({ k: 'cc_intestatario_doc_tipo', label: tr('Tipo doc. intestatario C/C'), upper: true })}
                      {vInput({ k: 'cc_intestatario_doc_num', label: tr('N. doc. intestatario C/C'), mono: true, upper: true })}
                      {vInput({ k: 'cc_intestatario_doc_emesso_da', label: tr('Rilasciato da') })}
                      {vInput({ k: 'cc_intestatario_doc_scadenza', label: tr('Scadenza doc.') })}
                    </>
                  )}
                  {checkboxes.cc_cointestato && (
                    <>
                      {vInput({ k: 'cc_secondo_nome', label: tr('2° intestatario C/C'), upper: true, span: 'md:col-span-2' })}
                      {vInput({ k: 'cc_secondo_cf', label: tr('CF 2° intestatario'), mono: true, upper: true, span: 'md:col-span-2' })}
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-4 pt-1">
              {chk('timbro_disponibile', tr('Timbro disponibile'))}
              {chk('referente_in_visura', tr('Referente in visura'))}
              {chk('accise_si', tr('Accise agevolate'))}
              {chk('iva_agevolata', tr('IVA agevolata al 10%'))}
            </div>
          </div>
        )}

        <div className="border-t border-line pt-4 grid grid-cols-1 md:grid-cols-4 gap-3">
          {vInput({ k: 'luce_pod', label: tr('Codice POD (Luce)'), mono: true, upper: true })}
          {vInput({ k: 'luce_fornitore_uscente', label: tr('Fornitore uscente luce') })}
          {vInput({ k: 'luce_consumo_annuo', label: tr('Consumo luce (kWh/anno)') })}
          <Field label={tr('Distributore luce')}>
            <DistributorSelect commodity="LUCE" value={values.luce_distributore || ''} onChange={(v) => setV('luce_distributore', v)} />
          </Field>
          {vInput({ k: 'gas_pdr', label: tr('Codice PDR (Gas)'), mono: true, maxLength: 14 })}
          {vInput({ k: 'gas_fornitore_uscente', label: tr('Fornitore uscente gas') })}
          {vInput({ k: 'gas_consumo_annuo', label: tr('Consumo gas (Smc/anno)') })}
          <Field label={tr('Distributore gas')}>
            <DistributorSelect commodity="GAS" value={values.gas_distributore || ''} onChange={(v) => setV('gas_distributore', v)} />
          </Field>
          {mode === 'privati' ? (
            vInput({ k: 'gas_remi', label: tr('Codice REMI gas'), mono: true, upper: true })
          ) : (
            vInput({ k: 'gas_distributore_remi', label: tr('REMI gas'), upper: true })
          )}
          {vInput({ k: 'gas_profilo_prelievo', label: tr('Profilo di prelievo gas (4 car.)'), mono: true, upper: true, maxLength: 4 })}
          <div className="md:col-span-4 pt-1">{chk(sameKey, mode === 'privati' ? tr('Fornitura allo stesso indirizzo di residenza') : tr('Fornitura allo stesso indirizzo della sede legale'))}</div>
          {street(fornPrefix, tr('Indirizzo di fornitura'))}
          {vInput({ k: `${fornPrefix}_civ`, label: tr('Civico di fornitura'), disabled: sameAsMain })}
          {sameAsMain
            ? vInput({ k: `${fornPrefix}_comune`, label: tr('Comune di fornitura'), disabled: true })
            : (
              <Field label={tr('Comune di fornitura')}>
                <ComuneAutocomplete
                  value={values[`${fornPrefix}_comune`] || ''}
                  onChange={(v) => setV(`${fornPrefix}_comune`, v)}
                  onSelect={(c) => setValues((p) => ({ ...p, [`${fornPrefix}_comune`]: c.nome, [`${fornPrefix}_prov`]: c.prov }))}
                />
              </Field>
            )}
          {vInput({ k: `${fornPrefix}_cap`, label: tr('CAP di fornitura'), mono: true, maxLength: 5, disabled: sameAsMain })}
          {vInput({ k: `${fornPrefix}_prov`, label: tr('Prov. di fornitura'), upper: true, maxLength: 2, disabled: sameAsMain })}
          {vInput({ k: 'fascia_oraria_qc', label: tr('Fascia oraria per la quality call') })}
          {vInput({ k: 'firma_luogo_data', label: tr('Luogo e data della firma') })}
          <div className="md:col-span-3 space-y-2 pb-1">
            <div className="flex items-center gap-4 flex-wrap">
              {chk('contatto_appuntamento', tr('Appuntamento'))}
              {chk('contatto_porta', tr('Porta a porta'))}
              {chk('contatto_cliente', tr('Contatto cliente'))}
              {chk('rinuncia_ripensamento', tr('Richiesta di esecuzione anticipata'))}
            </div>
            <div className={`rounded-md border px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 ${checkboxes.consenso_privacy ? 'border-emerald-200 bg-emerald-50/40' : 'border-rose-300 bg-rose-50/60'}`}>
              {chk('consenso_privacy', tr('Consenso privacy contrattuale'))}
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${checkboxes.consenso_privacy ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                {tr('Obbligatorio')}
              </span>
            </div>
            <div className="flex items-center gap-4 flex-wrap text-slate-700">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted">{tr('Facoltativi:')}</span>
              {chk('consenso_marketing', tr('Consenso marketing'))}
              {chk('consenso_profilazione', tr('Consenso profilazione'))}
              {chk('consenso_terzi', tr('Consenso a terzi'))}
            </div>
            {contractId && <p className="w-full text-xs text-muted">{tr('Tipo di contatto ed esecuzione anticipata valgono per questo modulo: nella pratica si cambiano da «Modifica pratica».')}</p>}
          </div>
        </div>

        {!parsedSummary && selectedClientId && saveToDb && !contractId && differences.length > 0 && (
          <div className="border-t border-line pt-4">
            {renderDifferences()}
          </div>
        )}

        <div className="border-t border-line pt-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap gap-4 text-xs">
            {selectedClientId && (
              <>
                <Checkbox checked={saveToDb} onChange={(e) => setSaveToDb(e.target.checked)} className="inline-flex gap-1.5 font-medium text-slate-700">
                  <Save className="w-3.5 h-3.5" /> {tr('Aggiorna scheda cliente e forniture nel gestionale')}
                </Checkbox>
                <Checkbox checked={attachToClient} onChange={(e) => setAttachToClient(e.target.checked)} className="inline-flex gap-1.5 font-medium text-slate-700">
                  {tr('Salva una copia negli allegati del cliente')}
                </Checkbox>
              </>
            )}
          </div>

          <Button
            onClick={() => generatePdf()}
            disabled={loading}
            variant="primary"
          >
            <FileCheck2 className="w-4 h-4" />
            {loading ? tr('Generazione PDF...') : tr('Genera e scarica il PDF')}
          </Button>
        </div>
        </div>
      </div>
    </div>
  );
}
