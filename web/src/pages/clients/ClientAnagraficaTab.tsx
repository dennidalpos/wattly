import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, Save } from 'lucide-react';
import {
  cfMismatches, computeCF, isExtraEuCitizenship, validateATECO, validateCAPForProv,
  validateCF, validateDateStatus, validateDocNumber, validateEmail, validateIBAN,
  validatePEC, validatePhone, validatePIVA, validateProv, validateREA, validateSDI,
  validateVisuraFreshness
} from '@shared/validators';
import { CONSENT_ORIGINS } from '@shared/contact';
import { companyName, missingClient } from '@shared/missing-data';
import { localDay } from '@shared/local-day';
import { api, ApiError } from '../../api/client';
import { MapButton } from '../../components/address/AddressMap';
import { CF_PARTS } from '../../lib/issues';
import { AttachmentBox, ID_DOC_CATEGORIES, ID_DOC_CATEGORY_OF } from '../../components/files/Attachments';
import { AddressSearch, type AddressValue } from '../../components/address/AddressSearch';
import { ComuneAutocomplete, type ComuneHit } from '../../components/address/ComuneAutocomplete';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { missingLabels, useConfirmMissing } from '../../components/records/useConfirmMissing';
import { TagInput } from '../../components/records/ClientTags';
import { ViesCheck } from '../../components/records/ViesCheck';
import { SharedContactNote, type ContactWarning } from '../../components/records/SharedContactNote';
import { fieldToneClass, ValidationBadge, ValidationSummaryBanner } from '../../components/records/ValidationBadge';
import { Checkbox, Button, Field, fieldErrorClass, Input, Select, Textarea, useAllowLeave, useToast, cardClass } from '../../components/ui';
import { EXAMPLE } from '../../lib/examples';
import { fmtDate } from '../../lib/format';
import { tr } from '../../i18n';

type Row = Record<string, any>;

const ORIGIN_LABELS: Record<(typeof CONSENT_ORIGINS)[number], string> = {
  FIRMATO_SU_MODULO: tr('Firmato su un modulo'), RICHIESTA_SITO: tr('Richiesta dal sito'), VOCE_REGISTRATA: tr('A voce, registrata'), ALTRO: tr('Altro')
};

/** Campo con etichetta (eventuale indicatore di validità accanto). */
function F({ label, badge, hint, error, className, children }: { label: string; badge?: React.ReactNode; hint?: string; error?: React.ReactNode; className?: string; children: React.ReactElement<Record<string, unknown>> }) {
  return <Field label={badge ? <>{label}{badge}</> : label} hint={hint} error={error} className={className}>{children}</Field>;
}

/** Blocco della scheda: titolo, campi e (se c'è) l'allegato originale affiancato. */
function Block({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    // Le colonne seguono la larghezza della scheda (@container sul modulo), non dello schermo: con un'anteprima affiancata restano leggibili
    <section className="group">
      <h3 className="px-4 py-2.5 bg-head border-y border-line text-sm font-semibold text-slate-900 group-first:border-t-0 group-first:rounded-t-[7px]">{title}</h3>
      <div className={`p-4 ${aside ? 'grid grid-cols-1 @min-[45rem]:grid-cols-[1fr_300px] gap-4 items-start' : ''}`}>
        <div className={`grid grid-cols-1 @min-[26rem]:grid-cols-2 gap-3 ${aside ? '' : '@min-[42rem]:grid-cols-4'}`}>{children}</div>
        {aside}
      </div>
    </section>
  );
}

/**
 * Scheda cliente → Anagrafica (Fase 33: flusso semplice).
 * In vista solo i dati essenziali (chi è, come contattarlo, indirizzo, documento, pagamento); accanto al documento
 * d'identità e alla visura c'è il file originale. I dati richiesti solo da alcune PDA stanno in "Altri dati".
 * I valori del modulo stanno nella pagina (servono anche a titolo, linguette e copia dati).
 */
export function ClientAnagraficaTab({ suppliers, clientId, form, setForm, dirty, onReset, onSaved, contactWarnings, media, hasActiveContract = false, onMediaChanged, onTodo }: {
  clientId: number;
  suppliers: Array<{ id: number; name: string }>;
  form: Row;
  setForm: React.Dispatch<React.SetStateAction<Row>>;
  dirty: boolean;
  onReset: () => void;
  /** `sent` = i campi mandati: ciò che si scrive mentre si salva resta da salvare */
  onSaved: (client: Row, contactWarnings: ContactWarning[], sent: Row) => void;
  /** Recapiti salvati che compaiono anche su altre schede */
  contactWarnings: ContactWarning[];
  media: Row[];
  hasActiveContract?: boolean;
  onMediaChanged: () => Promise<void> | void;
  /** Quanti campi e allegati restano da correggere o completare */
  onTodo: (n: number) => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const confirmMissing = useConfirmMissing();
  const allowLeave = useAllowLeave();
  const [saving, setSaving] = useState(false);
  /** Codice del comune di nascita scelto: vale solo finché nel campo c'è quel comune */
  const [birthCode, setBirthCode] = useState({ place: '', belf: '' });
  /** Riscontri autorevoli ISTAT/Belfiore dal server. */
  const [placeChecks, setPlaceChecks] = useState<Record<string, { known: boolean; ok: boolean; expectedProvs: string[] }>>({});
  const [belfMap, setBelfMap] = useState<Record<string, { belf: string; nome: string; prov: string } | null>>({});
  /** Consenso rimesso con i dati di quello di prima ancora scritti: vanno ricontrollati */
  const [renewed, setRenewed] = useState(false);
  /** Fase 22: errore del server mostrato sotto il campo identificativo che l'ha causato (C.F., P.IVA, IBAN…). */
  const [fieldErr, setFieldErr] = useState<{ field: string; text: string } | null>(null);
  const setF = (k: string, v: unknown) => {
    setForm((prev) => {
      const next: Row = { ...prev, [k]: v };
      // Per aziende/condomini evita il ritorno di vecchi recapiti salvati nelle colonne privato
      if (prev.clientType !== 'PRIVATE' && k === 'emailAmm') next.email = null;
      if (prev.clientType !== 'PRIVATE' && k === 'rappCellulare') next.cellulare = null;
      return next;
    });
    setFieldErr((fe) => (fe?.field === k ? null : fe));
  };
  const formRef = useRef<HTMLFormElement>(null);
  /** «Altri dati»: nella scheda ci sono altri riquadri che si aprono, come il riepilogo dei controlli. */
  const moreRef = useRef<HTMLDetailsElement>(null);
  // Verifica autorevole offline ISTAT/Belfiore di comuni, province e codice Belfiore del CF
  useEffect(() => {
    const places = [
      { key: 'residenza', comune: form.residenzaComune, prov: form.residenzaProv },
      { key: 'birth', comune: form.birthPlace, prov: form.birthProv, birth: true },
      { key: 'fatturazione', comune: form.fatturazioneComune, prov: form.fatturazioneProv },
      { key: 'rappBirth', comune: form.rappBirthPlace, prov: form.rappBirthProv, birth: true },
      { key: 'rappRes', comune: form.rappResComune, prov: form.rappResProv },
      { key: 'cc', comune: form.ccIntestatarioComune, prov: form.ccIntestatarioProv }
    ].filter((p) => String(p.comune || '').trim());
    const belfiore = [form.codiceFiscale, form.rappCf]
      .map((cf) => validateCF(cf).belf)
      .filter((b): b is string => Boolean(b));
    if (places.length === 0 && belfiore.length === 0) {
      setPlaceChecks({});
      setBelfMap({});
      return;
    }
    let active = true;
    const t = window.setTimeout(() => {
      api<{ places: typeof placeChecks; belfiore: typeof belfMap }>('/api/utils/validate-places', {
        method: 'POST',
        body: JSON.stringify({ places, belfiore })
      })
        .then((r) => {
          if (!active) return;
          setPlaceChecks(r.places || {});
          setBelfMap(r.belfiore || {});
        })
        .catch(() => { /* fallback silenzioso ai soli controlli locali */ });
    }, 350);
    return () => { active = false; window.clearTimeout(t); };
  }, [
    form.residenzaComune, form.residenzaProv, form.birthPlace, form.birthProv,
    form.fatturazioneComune, form.fatturazioneProv, form.rappBirthPlace, form.rappBirthProv,
    form.rappResComune, form.rappResProv, form.ccIntestatarioComune, form.ccIntestatarioProv,
    form.codiceFiscale, form.rappCf
  ]);
  // Il campo rifiutato può stare in "Altri dati", chiusi: si aprono e il cursore va lì
  useEffect(() => {
    if (!fieldErr) return;
    const el = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    el?.closest('details')?.setAttribute('open', '');
    el?.focus();
  }, [fieldErr]);
  const errorOf = (k: string) => fieldErr?.field === k && fieldErr.text;
  /** Classe del campo: rosso se il server l'ha rifiutato, altrimenti colore di validità. */
  const tone = (k: string, value: unknown, ok: boolean) =>
    fieldErr?.field === k ? fieldErrorClass : fieldToneClass(value as string, ok);

  const handleComputeCf = async () => {
    let belf = birthCode.place === form.birthPlace ? birthCode.belf : '';
    if (!belf && form.birthPlace) {
      const res = await api<{ comune: ComuneHit | null }>(`/api/utils/comuni/by-name?name=${encodeURIComponent(form.birthPlace)}`);
      if (res.comune) {
        belf = res.comune.belf;
        setBirthCode({ place: form.birthPlace, belf });
        if (!form.birthProv) setF('birthProv', res.comune.prov);
      }
    }
    const cf = computeCF(form.cognome || '', form.nome || '', form.sesso || '', form.birthDate || '', belf);
    if (!cf) {
      toast.error(tr('Per calcolare il codice fiscale servono cognome, nome, sesso, data e comune di nascita.'));
      return;
    }
    setF('codiceFiscale', cf);
    toast.success(tr('Codice fiscale calcolato: {{cf}}. Ricorda di salvare.', { cf }));
  };

  const handleDecodeCf = async () => {
    const res = validateCF(form.codiceFiscale);
    if (!res.ok || res.empty || !res.yyyy || !res.mm || !res.dd || !res.sex || !res.belf) {
      toast.error(tr('Scrivi prima un codice fiscale valido.'));
      return;
    }
    const isoBirth = `${res.yyyy}-${String(res.mm).padStart(2, '0')}-${String(res.dd).padStart(2, '0')}`;
    const comRes = await api<{ comune: ComuneHit | null }>(`/api/utils/comuni/by-belfiore/${encodeURIComponent(res.belf)}`);
    if (comRes.comune) setBirthCode({ place: comRes.comune.nome, belf: res.belf });
    setForm((prev) => ({
      ...prev,
      sesso: res.sex,
      birthDate: isoBirth,
      birthPlace: comRes.comune?.nome || prev.birthPlace,
      birthProv: comRes.comune?.prov || prev.birthProv
    }));
    toast.success(tr('Dati di nascita ricavati dal codice fiscale ({{isoBirth}}). Ricorda di salvare.', { isoBirth: fmtDate(isoBirth) }));
  };

  const saveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!(await confirmMissing(missingLabels(missingClient(form)), { once: String(clientId) }))) return;
    setSaving(true);
    setFieldErr(null);
    try {
      const updated = await api<{ client: Record<string, any>; contactWarnings: ContactWarning[] }>(`/api/clients/${clientId}`, {
        method: 'PUT',
        // L'agente qui non si cambia: se intanto il cliente è passato a un altro, il salvataggio non lo riporta indietro
        body: JSON.stringify({ ...form, assignedAgentId: undefined })
      });
      onSaved(updated.client, updated.contactWarnings, form);
      toast.success(tr('Anagrafica salvata.'));
    } catch (ex) {
      const errFieldName = ex instanceof ApiError && typeof ex.data.field === 'string' ? ex.data.field : '';
      setFieldErr(errFieldName ? { field: errFieldName, text: (ex as Error).message } : null);
      const dupId = ex instanceof ApiError ? Number(ex.data.duplicateClientId) || 0 : 0;
      if (dupId) {
        if (await confirm({ title: tr('Anagrafica non salvata'), message: tr('{{message}} Le modifiche fatte qui non vengono salvate.', { message: (ex as Error).message }), confirmLabel: tr('Apri la scheda esistente') })) { allowLeave(); void navigate(`/clienti/${dupId}`); }
      } else {
        toast.error(tr('Anagrafica non salvata: {{message}}', { message: (ex as Error).message }));
      }
    } finally {
      setSaving(false);
    }
  };

  const today = localDay();
  const isPriv = form.clientType === 'PRIVATE';
  const isCondo = form.clientType === 'CONDOMINIUM';
  const isBiz = !isPriv && !isCondo;
  const belfLookup = (b: string) => (b in belfMap ? belfMap[b] : null);
  const personCfVal = isPriv ? form.codiceFiscale : form.rappCf;
  const personCfParsed = validateCF(personCfVal);
  const personCfBelfKnown = !personCfParsed.belf || !(personCfParsed.belf in belfMap) || belfMap[personCfParsed.belf] !== null;
  const personCfOk = personCfParsed.ok;
  // Un comune soppresso non è nell'elenco di oggi: il codice resta valido
  const personCfText = personCfBelfKnown ? tr('Valido · Belfiore verificato') : tr('Valido · comune di nascita non in elenco');
  const mismatches = isPriv
    ? cfMismatches(form.codiceFiscale, form, belfLookup)
    : cfMismatches(form.rappCf, { cognome: form.rappCognome, nome: form.rappNome, sesso: form.rappSesso, birthDate: form.rappBirthDate, birthPlace: form.rappBirthPlace, birthProv: form.rappBirthProv }, belfLookup);
  // Per le aziende contatti e documento sono quelli del legale rappresentante / dell'amministrazione
  const k = {
    email: isPriv ? 'email' : 'emailAmm',
    cell: isPriv ? 'cellulare' : 'rappCellulare',
    tel: isPriv ? 'telefonoFisso' : 'telAziendale',
    docTipo: isPriv ? 'docTipo' : 'rappDocTipo',
    docNumero: isPriv ? 'docNumero' : 'rappDocNumero',
    docEmessoDa: isPriv ? 'docEmessoDa' : 'rappDocEmessoDa',
    docRilascio: isPriv ? 'docRilascio' : 'rappDocRilascio',
    docScadenza: isPriv ? 'docScadenza' : 'rappDocScadenza'
  };
  const emailVal = isPriv ? form.email : (form.emailAmm || form.email);
  const cellVal = isPriv ? form.cellulare : (form.rappCellulare || form.cellulare);
  const docTipo = form[k.docTipo] || '';
  const idDocs = media.filter((m) => ID_DOC_CATEGORIES.includes(m.category));
  const visure = media.filter((m) => m.category === 'VISURA_CAMERALE');
  const nomineAmm = media.filter((m) => m.category === 'NOMINA_AMMINISTRATORE');
  const privacyForms = media.filter((m) => m.category === 'PRIVACY_FIRMATA');
  const hasSignedPrivacy = media.some((m) => m.category === 'PRIVACY_FIRMATA' || m.category === 'PDA_FIRMATA');
  const ccHolderDocs = media.filter((m) => m.category === 'DOC_INTESTATARIO_CC');
  const permessiDocs = media.filter((m) => m.category === 'PERMESSO_SOGGIORNO');
  const delegheDocs = media.filter((m) => m.category === 'DELEGA_TITOLO_IMMOBILE');
  const check = (label: string, key: string) => (
    <Checkbox checked={Boolean(form[key])} onChange={(e) => setF(key, e.target.checked)} className="font-medium">{label}</Checkbox>
  );
  const capValid = (cap: unknown, prov: unknown) => validateCAPForProv(cap as string, prov as string);
  const placeValid = (placeKey: string, prov: unknown) => validateProv(prov as string) && (placeChecks[placeKey] ? placeChecks[placeKey].ok : true);
  const placeBadText = (placeKey: string, prov: unknown) => {
    if (!validateProv(prov as string)) return tr('Sigla non valida');
    const pc = placeChecks[placeKey];
    if (pc && !pc.ok && pc.expectedProvs.length > 0) return tr('Prov. attesa: {{p}}', { p: pc.expectedProvs.join('/') });
    return tr('Non valido');
  };
  const taxCodeOk = (v: unknown) => {
    const s = String(v ?? '').trim();
    if (!s) return true;
    return /^\d{11}$/.test(s) ? validatePIVA(s).ok : validateCF(s).ok;
  };
  const ccTipo = form.ccIntestatarioTipo || 'STESSO';
  const ibanCheck = validateIBAN(form.iban);
  const docRilStatus = validateDateStatus(form[k.docRilascio], { today, notFuture: true });
  const docScadStatus = validateDateStatus(form[k.docScadenza], { today, notExpired: true, minDate: form[k.docRilascio] });
  const docNumOk = validateDocNumber(docTipo, form[k.docNumero]);
  const visuraStatus = validateVisuraFreshness(form.visuraDate, today);
  const permScadStatus = validateDateStatus(form.permessoSoggiornoScad, { today, notExpired: true });
  const ccDocScadStatus = validateDateStatus(form.ccIntestatarioDocScadenza, { today, notExpired: true });
  const docRequired = Boolean(String(form[k.docNumero] || '').trim() || String(form[k.docTipo] || '').trim() || hasActiveContract);
  const permessoRequired = isPriv && (Boolean(String(form.permessoSoggiornoNum || '').trim()) || isExtraEuCitizenship(form.cittadinanza));
  const ccHolderDocRequired = ccTipo === 'DIVERSO' && form.modalitaPagamento !== 'BOLLETTINO';
  const nominaRequired = isCondo && Boolean(form.condominioConAmm);
  const contactMissing = !String(cellVal || '').trim() && !String(emailVal || '').trim();

  // Riepilogo sintetico errori di validazione e allegati obbligatori mancanti
  const summaryErrors: Array<{ label: string; detail?: string }> = [];
  if (isPriv) {
    if (!String(form.cognome || '').trim()) summaryErrors.push({ label: tr('Cognome'), detail: tr('Obbligatorio') });
    if (!String(form.nome || '').trim()) summaryErrors.push({ label: tr('Nome'), detail: tr('Obbligatorio') });
    if (!personCfOk) summaryErrors.push({ label: tr('Codice fiscale'), detail: tr('Non valido') });
    if (mismatches.length > 0) summaryErrors.push({ label: tr('Codice fiscale / Dati anagrafici'), detail: mismatches.map((x) => CF_PARTS[x]).join(', ') });
  } else if (isCondo) {
    if (!companyName(form)) summaryErrors.push({ label: tr('Denominazione condominio'), detail: tr('Obbligatorio') });
    if (!taxCodeOk(form.cfAzienda)) summaryErrors.push({ label: tr('Codice fiscale condominio'), detail: tr('Non valido') });
    if (!personCfOk) summaryErrors.push({ label: tr('Codice fiscale amministratore'), detail: tr('Non valido') });
  } else {
    if (!companyName(form)) summaryErrors.push({ label: tr('Ragione sociale'), detail: tr('Obbligatorio') });
    if (form.partitaIva && !validatePIVA(form.partitaIva).ok) summaryErrors.push({ label: tr('Partita IVA'), detail: tr('Non valida') });
    if (!personCfOk) summaryErrors.push({ label: tr('Codice fiscale legale rapp.'), detail: tr('Non valido') });
  }
  if (contactMissing) summaryErrors.push({ label: tr('Contatti'), detail: tr('Inserire almeno cellulare o email') });
  if (cellVal && !validatePhone(cellVal)) summaryErrors.push({ label: tr('Cellulare'), detail: tr('Non valido') });
  if (emailVal && !validateEmail(emailVal)) summaryErrors.push({ label: tr('Email'), detail: tr('Non valida') });
  if (!capValid(form.residenzaCap, form.residenzaProv)) summaryErrors.push({ label: 'CAP', detail: tr('Non valido o non coerente con la provincia') });
  if (!placeValid('residenza', form.residenzaProv)) summaryErrors.push({ label: tr('Comune e provincia'), detail: placeBadText('residenza', form.residenzaProv) });
  if (!docNumOk) summaryErrors.push({ label: tr('Numero documento'), detail: tr('Formato non coerente con il tipo') });
  if (!docRilStatus.ok) summaryErrors.push({ label: tr('Data rilascio documento'), detail: tr('Data nel futuro o non valida') });
  if (!docScadStatus.ok) summaryErrors.push({ label: tr('Scadenza documento'), detail: docScadStatus.reason === 'expired' ? tr('Documento scaduto') : tr('Prima del rilascio') });
  if (isBiz && !visuraStatus.ok) summaryErrors.push({ label: tr('Data visura camerale'), detail: visuraStatus.reason === 'stale' ? tr('Oltre 6 mesi') : tr('Non valida') });
  if (isBiz && !validateREA(form.reaNumber)) summaryErrors.push({ label: tr('Numero REA'), detail: tr('Formato es. MN-123456') });
  if (form.modalitaPagamento !== 'BOLLETTINO' && !String(form.iban || '').trim()) summaryErrors.push({ label: 'IBAN', detail: tr('Obbligatorio con SDD') });
  if (!ibanCheck.ok) summaryErrors.push({ label: 'IBAN', detail: ibanCheck.reason === 'cin' ? tr('CIN italiano errato') : tr('Non valido') });
  if (!form.consensoPrivacy) summaryErrors.push({ label: tr('Consenso privacy'), detail: tr('Obbligatorio') });
  if (docRequired && idDocs.length === 0) summaryErrors.push({ label: tr('Allegato documento d\'identità'), detail: tr('Obbligatorio') });
  if (isBiz && visure.length === 0) summaryErrors.push({ label: tr('Allegato visura camerale'), detail: tr('Obbligatorio per aziende') });
  if (nominaRequired && nomineAmm.length === 0) summaryErrors.push({ label: tr('Allegato nomina amministratore'), detail: tr('Obbligatorio per condominio con amministratore') });
  if (form.consensoPrivacy && !hasSignedPrivacy) summaryErrors.push({ label: tr('Allegato privacy / contratto firmato'), detail: tr('Obbligatorio con consenso attivo') });
  if (ccHolderDocRequired && ccHolderDocs.length === 0) summaryErrors.push({ label: tr('Allegato doc. intestatario C/C diverso'), detail: tr('Obbligatorio con C/C terzo') });

  // Errori presenti nella sezione richiudibile "Altri dati"
  const otherSectionErrors = [
    form[k.tel] && !validatePhone(form[k.tel]) ? tr('Telefono fisso') : '',
    form.pec && !validatePEC(form.pec) ? 'PEC' : '',
    !isPriv && form.sdi && !validateSDI(form.sdi) ? 'SDI' : '',
    isBiz && form.ateco && !validateATECO(form.ateco) ? 'ATECO' : '',
    !permScadStatus.ok ? tr('Scadenza permesso di soggiorno') : '',
    permessoRequired && permessiDocs.length === 0 ? tr('Allegato permesso di soggiorno') : '',
    Boolean(form.delegatoFlag) && delegheDocs.length === 0 ? tr('Allegato delega / titolo immobile') : '',
    Boolean(form.delegatoFlag) && form.delegatoCf && !validateCF(form.delegatoCf).ok ? tr('CF delegato') : ''
  ].filter(Boolean);
  for (const label of otherSectionErrors) summaryErrors.push({ label, detail: tr('in «Altri dati»') });

  const todo = summaryErrors.length;
  useEffect(() => { onTodo(todo); }, [todo, onTodo]);

  const consentData = Boolean(form.consensoMarketingData || form.consensoMarketingOrigine || form.consensoMarketingFornitoreId);

  const shared = (...fields: string[]) => <SharedContactNote warnings={contactWarnings} fields={fields} values={form} />;
  // Fisso, PEC e referente operativo stanno in "Altri dati": l'avviso non deve restare nascosto
  const hiddenShared = contactWarnings.some((w) => ['telefonoFisso', 'telAziendale', 'pec', 'referenteOperativo'].includes(w.field));
  useEffect(() => {
    if (hiddenShared) moreRef.current?.setAttribute('open', '');
  }, [hiddenShared]);

  return (
    <form ref={formRef} onSubmit={saveClient} className={`${cardClass} campi-scritti text-xs @container`}>
      {summaryErrors.length > 0 && (
        <div className="p-3 border-b border-line">
          <ValidationSummaryBanner errors={summaryErrors} />
        </div>
      )}
      <Block title={isPriv ? tr('Cliente') : isCondo ? tr('Condominio') : tr('Azienda / Partita IVA')}>
        <F label={tr('Tipo cliente')} error={errorOf('clientType')}>
          <Select value={form.clientType || 'PRIVATE'} onChange={(e) => setF('clientType', e.target.value)}>
            <option value="PRIVATE">{tr('Privato')}</option>
            <option value="BUSINESS">{tr('Azienda / P.IVA')}</option>
            <option value="CONDOMINIUM">{tr('Condominio')}</option>
          </Select>
        </F>
        {isPriv ? (
          <>
            <F label={tr('Cognome')} badge={<ValidationBadge value={form.cognome} isValid={Boolean(String(form.cognome || '').trim())} required />} error={errorOf('cognome')}><Input placeholder={EXAMPLE.cognome} value={form.cognome || ''} onChange={(e) => setF('cognome', e.target.value.toUpperCase())} className={tone('cognome', form.cognome, Boolean(String(form.cognome || '').trim()))} /></F>
            <F label={tr('Nome')} badge={<ValidationBadge value={form.nome} isValid={Boolean(String(form.nome || '').trim())} required />} error={errorOf('nome')}><Input placeholder={EXAMPLE.nome} value={form.nome || ''} onChange={(e) => setF('nome', e.target.value.toUpperCase())} className={tone('nome', form.nome, Boolean(String(form.nome || '').trim()))} /></F>
            <div>
              <F label={tr('Codice fiscale')} badge={<ValidationBadge value={form.codiceFiscale} isValid={personCfOk && mismatches.length === 0} validText={personCfText} invalidText={mismatches.length > 0 ? tr('Non corrisponde ai dati') : tr('Non valido')} />} error={errorOf('codiceFiscale')}>
              <Input placeholder={EXAMPLE.codiceFiscale} value={form.codiceFiscale || ''} onChange={(e) => setF('codiceFiscale', e.target.value.toUpperCase())} className={`${tone('codiceFiscale', form.codiceFiscale, personCfOk && mismatches.length === 0)} font-mono`} />
              </F>
              <div className="mt-1 flex gap-3">
                <Button variant="link" onClick={() => handleComputeCf().catch((e) => toast.error((e as Error).message))} title={tr('Calcola dal nome e dai dati di nascita')}>{tr('Calcola')}</Button>
                <Button variant="link" onClick={() => handleDecodeCf().catch((e) => toast.error((e as Error).message))} title={tr('Ricava data, sesso e comune di nascita dal codice')}>{tr('Ricava i dati di nascita')}</Button>
              </div>
              {mismatches.length > 0 && <p role="status" className="mt-1 text-amber-800">{tr('Non corrisponde a: {{list}}. Controlla il codice o i dati.', { list: mismatches.map((x) => CF_PARTS[x]).join(', ') })}</p>}
            </div>
            <F label={tr('Data di nascita')} error={errorOf('birthDate')}><Input type="date" value={form.birthDate || ''} onChange={(e) => setF('birthDate', e.target.value)} /></F>
            <F label={tr('Comune di nascita')} error={errorOf('birthPlace')}>
              <ComuneAutocomplete
                value={form.birthPlace || ''}
                onChange={(v) => setF('birthPlace', v)}
                onSelect={(c) => { setBirthCode({ place: c.nome, belf: c.belf }); setForm((p) => ({ ...p, birthPlace: c.nome, birthProv: c.prov })); }}
              />
            </F>
            <F label={tr('Prov. nascita')} badge={<ValidationBadge value={form.birthProv} isValid={placeValid('birth', form.birthProv)} invalidText={placeBadText('birth', form.birthProv)} />} error={errorOf('birthProv')}>
              <Input maxLength={2} placeholder={EXAMPLE.provincia} value={form.birthProv || ''} onChange={(e) => setF('birthProv', e.target.value.toUpperCase())} className={tone('birthProv', form.birthProv, placeValid('birth', form.birthProv))} />
            </F>
            <F label={tr('Sesso')} error={errorOf('sesso')}>
              <Select value={form.sesso || ''} onChange={(e) => setF('sesso', e.target.value)}>
                <option value="">—</option><option value="M">M</option><option value="F">F</option>
              </Select>
            </F>
          </>
        ) : isCondo ? (
          <>
            <F label={tr('Denominazione condominio')} badge={<ValidationBadge value={companyName(form)} isValid={Boolean(companyName(form))} required />} className="@min-[42rem]:col-span-2" error={errorOf('ragioneSociale')}><Input placeholder={EXAMPLE.ragioneSociale} value={companyName(form)} onChange={(e) => setF('ragioneSociale', e.target.value.toUpperCase())} className={tone('ragioneSociale', companyName(form), Boolean(companyName(form)))} /></F>
            <F label={tr('Codice fiscale condominio')} badge={<ValidationBadge value={form.cfAzienda} isValid={taxCodeOk(form.cfAzienda)} />} error={errorOf('cfAzienda')}>
              <Input placeholder={EXAMPLE.cfAzienda} value={form.cfAzienda || ''} onChange={(e) => setF('cfAzienda', e.target.value.toUpperCase())} className={`${tone('cfAzienda', form.cfAzienda, taxCodeOk(form.cfAzienda))} font-mono`} />
            </F>
            <F label={tr('N. unità immobiliari')} error={errorOf('numUnitaImmobiliari')}>
              <Input type="number" min={0} step={1} placeholder="12" value={form.numUnitaImmobiliari ?? ''} onChange={(e) => setF('numUnitaImmobiliari', e.target.value === '' ? null : Number(e.target.value))} />
            </F>
            <div className="col-span-full flex flex-wrap gap-4 pt-1">
              {check(tr('Condominio con amministratore'), 'condominioConAmm')}
            </div>
          </>
        ) : (
          <>
            <F label={tr('Ragione sociale')} badge={<ValidationBadge value={companyName(form)} isValid={Boolean(companyName(form))} required />} className="@min-[42rem]:col-span-2" error={errorOf('ragioneSociale')}><Input placeholder={EXAMPLE.ragioneSociale} value={companyName(form)} onChange={(e) => setF('ragioneSociale', e.target.value.toUpperCase())} className={tone('ragioneSociale', companyName(form), Boolean(companyName(form)))} /></F>
            <div>
            <F label={tr('Partita IVA')} badge={<ValidationBadge value={form.partitaIva} isValid={validatePIVA(form.partitaIva).ok} />} error={errorOf('partitaIva')}>
              <Input placeholder={EXAMPLE.partitaIva} value={form.partitaIva || ''} onChange={(e) => setF('partitaIva', e.target.value)} className={`${tone('partitaIva', form.partitaIva, validatePIVA(form.partitaIva).ok)} font-mono`} />
            </F>
              {form.partitaIva?.trim() && <ViesCheck value={form.partitaIva} />}
            </div>
          </>
        )}
      </Block>

      <Block title={isPriv ? tr('Contatti e indirizzo') : isCondo ? tr('Contatti e indirizzo del condominio') : tr('Contatti e sede legale')} aside={form.residenzaComune?.trim() ? <MapButton labelled address={`${[form.residenzaVia, form.residenzaCiv].filter(Boolean).join(' ')}, ${form.residenzaCap || ''} ${form.residenzaComune}${form.residenzaProv ? ` (${form.residenzaProv})` : ''}`} /> : undefined}>
        <div>
          <F label={tr('Cellulare')} badge={<ValidationBadge value={cellVal} isValid={validatePhone(cellVal)} required={contactMissing} missingText={tr('Cellulare o email')} />} error={errorOf(k.cell)}>
            <Input placeholder={EXAMPLE.cellulare} value={cellVal || ''} onChange={(e) => setF(k.cell, e.target.value)} className={tone(k.cell, cellVal, validatePhone(cellVal))} />
          </F>
          {shared('cellulare', 'rappCellulare')}
        </div>
        <div>
          <F label={tr('Email')} badge={<ValidationBadge value={emailVal} isValid={validateEmail(emailVal)} required={contactMissing} missingText={tr('Email o cellulare')} />} error={errorOf(k.email)}>
            <Input type="email" placeholder={EXAMPLE.email} value={emailVal || ''} onChange={(e) => setF(k.email, e.target.value)} className={tone(k.email, emailVal, validateEmail(emailVal))} />
          </F>
          {shared('email', 'emailAmm')}
        </div>
        <F label={isPriv ? tr('Via di residenza') : isCondo ? tr('Via del condominio') : tr('Via sede legale')} className="@min-[42rem]:col-span-2" error={errorOf('residenzaVia')}>
          <AddressSearch placeholder={EXAMPLE.via} value={{ via: form.residenzaVia, civico: form.residenzaCiv, cap: form.residenzaCap, comune: form.residenzaComune, provincia: form.residenzaProv }} onVia={(v) => setF('residenzaVia', v)}
            onPick={(a: AddressValue) => setForm((p) => ({ ...p, residenzaVia: a.via, residenzaCiv: a.civico, residenzaCap: a.cap, residenzaComune: a.comune, residenzaProv: a.provincia }))} />
        </F>
        <F label={tr('Civico')} error={errorOf('residenzaCiv')}><Input placeholder={EXAMPLE.civico} value={form.residenzaCiv || ''} onChange={(e) => setF('residenzaCiv', e.target.value)} /></F>
        <F label="CAP" badge={<ValidationBadge value={form.residenzaCap} isValid={capValid(form.residenzaCap, form.residenzaProv)} invalidText={tr('CAP non coerente')} />} error={errorOf('residenzaCap')}>
          <Input maxLength={5} placeholder={EXAMPLE.cap} value={form.residenzaCap || ''} onChange={(e) => setF('residenzaCap', e.target.value)} className={`${tone('residenzaCap', form.residenzaCap, capValid(form.residenzaCap, form.residenzaProv))} font-mono`} />
        </F>
        <F label={tr('Comune e provincia')} badge={<ValidationBadge value={form.residenzaProv || form.residenzaComune} isValid={placeValid('residenza', form.residenzaProv)} validText={placeChecks.residenza?.known ? tr('Comune ISTAT verificato') : tr('Valido')} invalidText={placeBadText('residenza', form.residenzaProv)} />} className="@min-[42rem]:col-span-2" error={errorOf('residenzaComune') || errorOf('residenzaProv')}>
          <div className="flex gap-1">
            <div className="flex-1">
              <ComuneAutocomplete aria-label={tr('Comune')} value={form.residenzaComune || ''} onChange={(v) => setF('residenzaComune', v)} onSelect={(c) => setForm((p) => ({ ...p, residenzaComune: c.nome, residenzaProv: c.prov }))} />
            </div>
            <Input maxLength={2} aria-label={tr('Provincia')} placeholder={EXAMPLE.provincia} value={form.residenzaProv || ''} onChange={(e) => setF('residenzaProv', e.target.value.toUpperCase())} className={`w-14 text-center ${tone('residenzaProv', form.residenzaProv, placeValid('residenza', form.residenzaProv))}`} />
          </div>
        </F>
        {!isPriv && (
          <div className="col-span-full space-y-3 pt-1">
            {check(tr('Indirizzo di fatturazione diverso'), 'fatturazioneDiversa')}
            {Boolean(form.fatturazioneDiversa) && (
              <div className="grid grid-cols-1 @min-[26rem]:grid-cols-2 @min-[42rem]:grid-cols-4 gap-3 rounded-md border border-line bg-slate-50/60 p-3">
                <F label={tr('Via fatturazione')} className="@min-[42rem]:col-span-2" error={errorOf('fatturazioneVia')}>
                  <AddressSearch placeholder={EXAMPLE.via} value={{ via: form.fatturazioneVia, civico: form.fatturazioneCiv, cap: form.fatturazioneCap, comune: form.fatturazioneComune, provincia: form.fatturazioneProv }} onVia={(v) => setF('fatturazioneVia', v)}
                    onPick={(a: AddressValue) => setForm((p) => ({ ...p, fatturazioneVia: a.via, fatturazioneCiv: a.civico, fatturazioneCap: a.cap, fatturazioneComune: a.comune, fatturazioneProv: a.provincia }))} />
                </F>
                <F label={tr('Civico')} error={errorOf('fatturazioneCiv')}><Input placeholder={EXAMPLE.civico} value={form.fatturazioneCiv || ''} onChange={(e) => setF('fatturazioneCiv', e.target.value)} /></F>
                <F label="CAP" badge={<ValidationBadge value={form.fatturazioneCap} isValid={capValid(form.fatturazioneCap, form.fatturazioneProv)} invalidText={tr('CAP non coerente')} />} error={errorOf('fatturazioneCap')}>
                  <Input maxLength={5} placeholder={EXAMPLE.cap} value={form.fatturazioneCap || ''} onChange={(e) => setF('fatturazioneCap', e.target.value)} className={`${tone('fatturazioneCap', form.fatturazioneCap, capValid(form.fatturazioneCap, form.fatturazioneProv))} font-mono`} />
                </F>
                <F label={tr('Comune e provincia fatturazione')} badge={<ValidationBadge value={form.fatturazioneProv || form.fatturazioneComune} isValid={placeValid('fatturazione', form.fatturazioneProv)} validText={placeChecks.fatturazione?.known ? tr('Comune ISTAT verificato') : tr('Valido')} invalidText={placeBadText('fatturazione', form.fatturazioneProv)} />} className="@min-[42rem]:col-span-2" error={errorOf('fatturazioneComune') || errorOf('fatturazioneProv')}>
                  <div className="flex gap-1">
                    <div className="flex-1">
                      <ComuneAutocomplete aria-label={tr('Comune fatturazione')} value={form.fatturazioneComune || ''} onChange={(v) => setF('fatturazioneComune', v)} onSelect={(c) => setForm((p) => ({ ...p, fatturazioneComune: c.nome, fatturazioneProv: c.prov }))} />
                    </div>
                    <Input maxLength={2} aria-label={tr('Provincia fatturazione')} placeholder={EXAMPLE.provincia} value={form.fatturazioneProv || ''} onChange={(e) => setF('fatturazioneProv', e.target.value.toUpperCase())} className={`w-14 text-center ${tone('fatturazioneProv', form.fatturazioneProv, placeValid('fatturazione', form.fatturazioneProv))}`} />
                  </div>
                </F>
              </div>
            )}
          </div>
        )}
      </Block>

      <Block
        title={isPriv ? tr('Documento d\'identità') : isCondo ? tr('Amministratore / Studio e documento') : tr('Legale rappresentante e suo documento')}
        aside={
          <div className="space-y-3">
            <AttachmentBox
              clientId={clientId}
              title={tr('Documento originale')}
              items={idDocs}
              uploadCategory={ID_DOC_CATEGORY_OF[docTipo] || 'CI_FRONTE_RETRO'}
              allowedCategories={ID_DOC_CATEGORIES}
              required={docRequired}
              requiredReason={tr('Copia documento obbligatoria con dati inseriti o pratiche attive')}
              onChanged={onMediaChanged}
            />
            {nominaRequired && (
              <AttachmentBox
                clientId={clientId}
                title={tr('Nomina amministratore')}
                items={nomineAmm}
                uploadCategory="NOMINA_AMMINISTRATORE"
                allowedCategories={['NOMINA_AMMINISTRATORE']}
                required
                requiredReason={tr('Delibera di nomina obbligatoria per condominio con amministratore')}
                onChanged={onMediaChanged}
              />
            )}
          </div>
        }
      >
        {isCondo && (
          <>
            <F label={tr('Studio di amministrazione')} className="@min-[26rem]:col-span-2" error={errorOf('studioAmmNome')}>
              <Input placeholder={EXAMPLE.studio} value={form.studioAmmNome || ''} onChange={(e) => setF('studioAmmNome', e.target.value.toUpperCase())} />
            </F>
            <F label={tr('P.IVA / CF studio')} badge={<ValidationBadge value={form.studioAmmPiva} isValid={taxCodeOk(form.studioAmmPiva)} />} error={errorOf('studioAmmPiva')}>
              <Input placeholder={EXAMPLE.partitaIva} value={form.studioAmmPiva || ''} onChange={(e) => setF('studioAmmPiva', e.target.value.toUpperCase())} className={`${tone('studioAmmPiva', form.studioAmmPiva, taxCodeOk(form.studioAmmPiva))} font-mono`} />
            </F>
            <div>
              <F label={tr('Contatti studio (email/tel/PEC)')} error={errorOf('studioAmmContatti')}>
                <Input value={form.studioAmmContatti || ''} onChange={(e) => setF('studioAmmContatti', e.target.value)} />
              </F>
              {shared('studioAmmContatti')}
            </div>
          </>
        )}
        {!isPriv && (
          <>
            <F label={tr('Cognome')} error={errorOf('rappCognome')}><Input placeholder={EXAMPLE.cognome} value={form.rappCognome || ''} onChange={(e) => setF('rappCognome', e.target.value.toUpperCase())} /></F>
            <F label={tr('Nome')} error={errorOf('rappNome')}><Input placeholder={EXAMPLE.nome} value={form.rappNome || ''} onChange={(e) => setF('rappNome', e.target.value.toUpperCase())} /></F>
            <div className="@min-[42rem]:col-span-2">
              <F label={tr('Codice fiscale')} badge={<ValidationBadge value={form.rappCf} isValid={personCfOk && mismatches.length === 0} validText={personCfText} invalidText={mismatches.length > 0 ? tr('Non corrisponde ai dati') : tr('Non valido')} />} error={errorOf('rappCf')}>
                <Input placeholder={EXAMPLE.rappCf} value={form.rappCf || ''} onChange={(e) => setF('rappCf', e.target.value.toUpperCase())} className={`${tone('rappCf', form.rappCf, personCfOk && mismatches.length === 0)} font-mono`} />
              </F>
              {mismatches.length > 0 && <p role="status" className="mt-1 text-amber-800">{tr('Non corrisponde a: {{list}}. Controlla il codice o i dati.', { list: mismatches.map((x) => CF_PARTS[x]).join(', ') })}</p>}
            </div>
            <F label={tr('Qualifica')} error={errorOf('rappQualifica')}><Input placeholder={tr('Amministratore')} value={form.rappQualifica || ''} onChange={(e) => setF('rappQualifica', e.target.value)} /></F>
            <F label={tr('Sesso')} error={errorOf('rappSesso')}>
              <Select value={form.rappSesso || ''} onChange={(e) => setF('rappSesso', e.target.value)}>
                <option value="">—</option><option value="M">M</option><option value="F">F</option>
              </Select>
            </F>
            <F label={tr('Data di nascita')} error={errorOf('rappBirthDate')}><Input type="date" value={form.rappBirthDate || ''} onChange={(e) => setF('rappBirthDate', e.target.value)} /></F>
            <F label={tr('Comune e prov. di nascita')} badge={<ValidationBadge value={form.rappBirthProv || form.rappBirthPlace} isValid={placeValid('rappBirth', form.rappBirthProv)} validText={placeChecks.rappBirth?.known ? tr('Comune ISTAT verificato') : tr('Valido')} invalidText={placeBadText('rappBirth', form.rappBirthProv)} />} error={errorOf('rappBirthPlace') || errorOf('rappBirthProv')}>
              <div className="flex gap-1">
                <div className="flex-1">
                  <ComuneAutocomplete aria-label={tr('Comune di nascita')} value={form.rappBirthPlace || ''} onChange={(v) => setF('rappBirthPlace', v)} onSelect={(c) => setForm((p) => ({ ...p, rappBirthPlace: c.nome, rappBirthProv: c.prov }))} />
                </div>
                <Input maxLength={2} aria-label={tr('Provincia nascita')} placeholder={EXAMPLE.provincia} value={form.rappBirthProv || ''} onChange={(e) => setF('rappBirthProv', e.target.value.toUpperCase())} className={`w-14 text-center ${tone('rappBirthProv', form.rappBirthProv, placeValid('rappBirth', form.rappBirthProv))}`} />
              </div>
            </F>
          </>
        )}
        <F label={tr('Tipo')} error={errorOf(k.docTipo)}>
          <Select value={docTipo} onChange={(e) => setF(k.docTipo, e.target.value)}>
            <option value="">—</option><option value="CI">{tr('Carta d\'identità')}</option><option value="PATENTE">{tr('Patente')}</option><option value="PASSAPORTO">{tr('Passaporto')}</option>
          </Select>
        </F>
        <F label={tr('Numero')} badge={<ValidationBadge value={form[k.docNumero]} isValid={docNumOk} invalidText={tr('Formato non valido')} />} error={errorOf(k.docNumero)}>
          <Input placeholder={EXAMPLE.documento} value={form[k.docNumero] || ''} onChange={(e) => setF(k.docNumero, e.target.value.toUpperCase())} className={`font-mono ${tone(k.docNumero, form[k.docNumero], docNumOk)}`} />
        </F>
        <F label={tr('Rilasciato da')} error={errorOf(k.docEmessoDa)}><Input placeholder={EXAMPLE.emessoDa} value={form[k.docEmessoDa] || ''} onChange={(e) => setF(k.docEmessoDa, e.target.value)} /></F>
        <F label={tr('Rilasciato il')} badge={<ValidationBadge value={form[k.docRilascio]} isValid={docRilStatus.ok} invalidText={tr('Data futura o non valida')} />} error={errorOf(k.docRilascio)}>
          <Input type="date" value={form[k.docRilascio] || ''} onChange={(e) => setF(k.docRilascio, e.target.value)} className={tone(k.docRilascio, form[k.docRilascio], docRilStatus.ok)} />
        </F>
        <F label={tr('Scade il')} badge={<ValidationBadge value={form[k.docScadenza]} isValid={docScadStatus.ok} invalidText={docScadStatus.reason === 'expired' ? tr('Documento scaduto') : tr('Prima del rilascio')} />} error={errorOf(k.docScadenza)}>
          <Input type="date" value={form[k.docScadenza] || ''} onChange={(e) => setF(k.docScadenza, e.target.value)} className={tone(k.docScadenza, form[k.docScadenza], docScadStatus.ok)} />
        </F>
      </Block>

      {isBiz && (
        <Block
          title={tr('Visura camerale')}
          aside={
            <AttachmentBox
              clientId={clientId}
              title={tr('Visura originale')}
              items={visure}
              uploadCategory="VISURA_CAMERALE"
              allowedCategories={['VISURA_CAMERALE']}
              required
              requiredReason={tr('Visura camerale obbligatoria per clienti aziendali')}
              onChanged={onMediaChanged}
            />
          }
        >
          <F label={tr('Data della visura')} badge={<ValidationBadge value={form.visuraDate} isValid={visuraStatus.ok} validText={tr('Entro 6 mesi')} invalidText={visuraStatus.reason === 'stale' ? tr('Oltre 6 mesi') : tr('Data non valida')} />} error={errorOf('visuraDate')}>
            <Input type="date" value={form.visuraDate || ''} onChange={(e) => setF('visuraDate', e.target.value)} className={tone('visuraDate', form.visuraDate, visuraStatus.ok)} />
          </F>
          <F label={tr('Numero REA')} badge={<ValidationBadge value={form.reaNumber} isValid={validateREA(form.reaNumber)} invalidText={tr('Es. MN-123456')} />} error={errorOf('reaNumber')}>
            <Input placeholder={EXAMPLE.rea} value={form.reaNumber || ''} onChange={(e) => setF('reaNumber', e.target.value.toUpperCase())} className={`font-mono ${tone('reaNumber', form.reaNumber, validateREA(form.reaNumber))}`} />
          </F>
          <div className="@min-[42rem]:col-span-2 flex items-end pb-2">{check(tr('Il referente compare in visura'), 'referenteInVisura')}</div>
        </Block>
      )}

      <Block
        title={tr('Pagamento e intestatario C/C')}
        aside={
          ccTipo === 'DIVERSO' ? (
            <AttachmentBox
              clientId={clientId}
              title={tr('Documento intestatario C/C diverso')}
              items={ccHolderDocs}
              uploadCategory="DOC_INTESTATARIO_CC"
              allowedCategories={['DOC_INTESTATARIO_CC']}
              required={ccHolderDocRequired}
              requiredReason={tr('Documento obbligatorio per intestatario C/C diverso')}
              onChanged={onMediaChanged}
            />
          ) : undefined
        }
      >
        <F label={tr('Modalità')} error={errorOf('modalitaPagamento')}>
          <Select value={form.modalitaPagamento || 'SDD'} onChange={(e) => setF('modalitaPagamento', e.target.value)}>
            <option value="SDD">{tr('Addebito su conto (SDD)')}</option><option value="BOLLETTINO">{tr('Bollettino')}</option>
          </Select>
        </F>
        <F label={tr('Invio bolletta')} error={errorOf('bollettaModalita')}>
          <Select value={form.bollettaModalita || 'WEB'} onChange={(e) => setF('bollettaModalita', e.target.value)}>
            <option value="WEB">{tr('Digitale (email / area web)')}</option>
            <option value="CARTACEA">{tr('Cartacea')}</option>
            {!isPriv && <option value="SOLO_SDI">{tr('Solo SDI')}</option>}
          </Select>
        </F>
        <F label="IBAN" badge={<ValidationBadge value={form.iban} isValid={ibanCheck.ok} required={form.modalitaPagamento !== 'BOLLETTINO'} validText={ibanCheck.abi ? tr('Valido · CIN e MOD-97 verificati') : tr('Valido')} invalidText={ibanCheck.reason === 'cin' ? tr('CIN italiano errato') : tr('Non valido')} />} error={errorOf('iban')} className="@min-[26rem]:col-span-2">
          <Input placeholder={EXAMPLE.iban} value={form.iban || ''} onChange={(e) => setF('iban', e.target.value.toUpperCase())} className={`${tone('iban', form.iban, ibanCheck.ok)} font-mono`} />
        </F>
        <F label={tr('Intestatario del conto')} error={errorOf('ccIntestatarioTipo')} className="@min-[26rem]:col-span-2">
          <Select value={ccTipo} onChange={(e) => setF('ccIntestatarioTipo', e.target.value)}>
            <option value="STESSO">{isPriv ? tr('Stesso cliente') : isCondo ? tr('Stesso condominio') : tr('Stessa azienda')}</option>
            {isBiz && <option value="DITTA_PF">{tr('Titolare ditta individuale (persona fisica)')}</option>}
            <option value="DIVERSO">{tr('Intestatario C/C diverso (soggetto terzo)')}</option>
            <option value="COINTESTATO">{tr('Conto cointestato')}</option>
          </Select>
        </F>
        {ccTipo === 'DIVERSO' && (
          <fieldset className="col-span-full grid grid-cols-1 @min-[26rem]:grid-cols-2 @min-[42rem]:grid-cols-4 gap-3 rounded-md border border-amber-200 bg-amber-50/50 p-3">
            <legend className="px-1 font-semibold text-amber-900">{tr('Dati intestatario C/C diverso (pagatore terzo)')}</legend>
            <F label={tr('Nome e cognome / Ragione sociale')} className="@min-[42rem]:col-span-2" error={errorOf('ccIntestatarioNome')}>
              <Input placeholder={tr('ROSSI GIUSEPPE')} value={form.ccIntestatarioNome || ''} onChange={(e) => setF('ccIntestatarioNome', e.target.value.toUpperCase())} />
            </F>
            <F label={tr('Codice fiscale / P.IVA')} badge={<ValidationBadge value={form.ccIntestatarioCf} isValid={taxCodeOk(form.ccIntestatarioCf)} />} error={errorOf('ccIntestatarioCf')}>
              <Input placeholder={EXAMPLE.codiceFiscale} value={form.ccIntestatarioCf || ''} onChange={(e) => setF('ccIntestatarioCf', e.target.value.toUpperCase())} className={`${tone('ccIntestatarioCf', form.ccIntestatarioCf, taxCodeOk(form.ccIntestatarioCf))} font-mono`} />
            </F>
            <F label={tr('Relazione / qualifica')} error={errorOf('ccIntestatarioRelazione')}>
              <Input placeholder={tr('Es. coniuge, socio, delegato')} value={form.ccIntestatarioRelazione || ''} onChange={(e) => setF('ccIntestatarioRelazione', e.target.value)} />
            </F>
            <F label={tr('Indirizzo (via)')} className="@min-[42rem]:col-span-2" error={errorOf('ccIntestatarioVia')}>
              <AddressSearch
                placeholder={EXAMPLE.via}
                value={{ via: form.ccIntestatarioVia, civico: form.ccIntestatarioCivico, cap: form.ccIntestatarioCap, comune: form.ccIntestatarioComune, provincia: form.ccIntestatarioProv }}
                onVia={(v) => setF('ccIntestatarioVia', v)}
                onPick={(a: AddressValue) => setForm((p) => ({ ...p, ccIntestatarioVia: a.via, ccIntestatarioCivico: a.civico, ccIntestatarioCap: a.cap, ccIntestatarioComune: a.comune, ccIntestatarioProv: a.provincia }))}
              />
            </F>
            <F label={tr('Civico')} error={errorOf('ccIntestatarioCivico')}>
              <Input placeholder={EXAMPLE.civico} value={form.ccIntestatarioCivico || ''} onChange={(e) => setF('ccIntestatarioCivico', e.target.value)} />
            </F>
            <F label="CAP" badge={<ValidationBadge value={form.ccIntestatarioCap} isValid={capValid(form.ccIntestatarioCap, form.ccIntestatarioProv)} invalidText={tr('CAP non coerente')} />} error={errorOf('ccIntestatarioCap')}>
              <Input maxLength={5} placeholder={EXAMPLE.cap} value={form.ccIntestatarioCap || ''} onChange={(e) => setF('ccIntestatarioCap', e.target.value)} className={`${tone('ccIntestatarioCap', form.ccIntestatarioCap, capValid(form.ccIntestatarioCap, form.ccIntestatarioProv))} font-mono`} />
            </F>
            <F label={tr('Comune e provincia')} badge={<ValidationBadge value={form.ccIntestatarioProv || form.ccIntestatarioComune} isValid={placeValid('cc', form.ccIntestatarioProv)} validText={placeChecks.cc?.known ? tr('Comune ISTAT verificato') : tr('Valido')} invalidText={placeBadText('cc', form.ccIntestatarioProv)} />} className="@min-[42rem]:col-span-2" error={errorOf('ccIntestatarioComune') || errorOf('ccIntestatarioProv')}>
              <div className="flex gap-1">
                <div className="flex-1">
                  <ComuneAutocomplete aria-label={tr('Comune intestatario C/C')} value={form.ccIntestatarioComune || ''} onChange={(v) => setF('ccIntestatarioComune', v)} onSelect={(c) => setForm((p) => ({ ...p, ccIntestatarioComune: c.nome, ccIntestatarioProv: c.prov }))} />
                </div>
                <Input maxLength={2} aria-label={tr('Provincia intestatario C/C')} placeholder={EXAMPLE.provincia} value={form.ccIntestatarioProv || ''} onChange={(e) => setF('ccIntestatarioProv', e.target.value.toUpperCase())} className={`w-14 text-center ${tone('ccIntestatarioProv', form.ccIntestatarioProv, placeValid('cc', form.ccIntestatarioProv))}`} />
              </div>
            </F>
            <F label={tr('Tipo documento')} error={errorOf('ccIntestatarioDocTipo')}>
              <Select value={form.ccIntestatarioDocTipo || ''} onChange={(e) => setF('ccIntestatarioDocTipo', e.target.value)}>
                <option value="">—</option><option value="CI">{tr('Carta d\'identità')}</option><option value="PATENTE">{tr('Patente')}</option><option value="PASSAPORTO">{tr('Passaporto')}</option>
              </Select>
            </F>
            <F label={tr('N. documento')} error={errorOf('ccIntestatarioDocNum')}>
              <Input placeholder={EXAMPLE.documento} value={form.ccIntestatarioDocNum || ''} onChange={(e) => setF('ccIntestatarioDocNum', e.target.value.toUpperCase())} className="font-mono" />
            </F>
            <F label={tr('Rilasciato da')} error={errorOf('ccIntestatarioDocEmessoDa')}>
              <Input placeholder={EXAMPLE.emessoDa} value={form.ccIntestatarioDocEmessoDa || ''} onChange={(e) => setF('ccIntestatarioDocEmessoDa', e.target.value)} />
            </F>
            <F label={tr('Scade il')} badge={<ValidationBadge value={form.ccIntestatarioDocScadenza} isValid={ccDocScadStatus.ok} invalidText={tr('Documento scaduto')} />} error={errorOf('ccIntestatarioDocScadenza')}>
              <Input type="date" value={form.ccIntestatarioDocScadenza || ''} onChange={(e) => setF('ccIntestatarioDocScadenza', e.target.value)} className={tone('ccIntestatarioDocScadenza', form.ccIntestatarioDocScadenza, ccDocScadStatus.ok)} />
            </F>
          </fieldset>
        )}
        {ccTipo === 'COINTESTATO' && (
          <fieldset className="col-span-full grid grid-cols-1 @min-[26rem]:grid-cols-2 gap-3 rounded-md border border-line bg-slate-50/60 p-3">
            <legend className="px-1 font-semibold text-slate-800">{tr('Secondo intestatario del conto')}</legend>
            <F label={tr('Nome e cognome')} error={errorOf('ccSecondoIntestatarioNome')}>
              <Input value={form.ccSecondoIntestatarioNome || ''} onChange={(e) => setF('ccSecondoIntestatarioNome', e.target.value.toUpperCase())} />
            </F>
            <F label={tr('Codice fiscale')} badge={<ValidationBadge value={form.ccSecondoIntestatarioCf} isValid={validateCF(form.ccSecondoIntestatarioCf).ok} />} error={errorOf('ccSecondoIntestatarioCf')}>
              <Input placeholder={EXAMPLE.codiceFiscale} value={form.ccSecondoIntestatarioCf || ''} onChange={(e) => setF('ccSecondoIntestatarioCf', e.target.value.toUpperCase())} className={`${tone('ccSecondoIntestatarioCf', form.ccSecondoIntestatarioCf, validateCF(form.ccSecondoIntestatarioCf).ok)} font-mono`} />
            </F>
          </fieldset>
        )}
      </Block>

      <Block
        title={tr('Consensi firmati')}
        aside={
          <AttachmentBox
            clientId={clientId}
            title={tr('Privacy firmata')}
            items={privacyForms}
            uploadCategory="PRIVACY_FIRMATA"
            allowedCategories={['PRIVACY_FIRMATA', 'PDA_FIRMATA']}
            required={Boolean(form.consensoPrivacy)}
            satisfied={hasSignedPrivacy}
            requiredReason={tr('Caricare privacy o contratto firmato per confermare il consenso')}
            onChanged={onMediaChanged}
          />
        }
      >
        <div className={`col-span-full rounded-md border p-3 ${form.consensoPrivacy ? 'border-emerald-200 bg-emerald-50/40' : 'border-rose-300 bg-rose-50/60'}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {check(tr('Trattamento dei dati (privacy contrattuale)'), 'consensoPrivacy')}
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${form.consensoPrivacy ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
              {form.consensoPrivacy ? tr('Obbligatorio · acquisito') : tr('Obbligatorio')}
            </span>
          </div>
        </div>
        <div className="col-span-full grid grid-cols-1 @min-[26rem]:grid-cols-3 gap-2 pt-1">
          <p className="col-span-full text-xs font-semibold uppercase tracking-wide text-muted">{tr('Consensi facoltativi')}</p>
          <Checkbox checked={Boolean(form.consensoMarketing)} onChange={(e) => { setF('consensoMarketing', e.target.checked); setRenewed(e.target.checked && consentData); }} className="font-medium">{tr('Consenso marketing')}</Checkbox>
          {check(tr('Consenso profilazione'), 'consensoProfilazione')}
          {check(tr('Consenso a terzi'), 'consensoTerzi')}
        </div>
        {(Boolean(form.consensoMarketing) || consentData) && (
          <fieldset className="col-span-full grid grid-cols-1 @min-[26rem]:grid-cols-3 gap-3">
            <legend className="mb-2 font-semibold text-slate-900">{tr('Quando e come è stato dato il consenso marketing')}</legend>
            <F label={tr('Data del consenso')} error={errorOf('consensoMarketingData')}><Input type="date" value={form.consensoMarketingData || ''} onChange={(e) => setF('consensoMarketingData', e.target.value)} /></F>
            <F label={tr('Origine del consenso')} error={errorOf('consensoMarketingOrigine')}>
              <Select value={form.consensoMarketingOrigine || ''} onChange={(e) => setF('consensoMarketingOrigine', e.target.value)}>
                <option value="">—</option>
                {CONSENT_ORIGINS.map((o) => <option key={o} value={o}>{ORIGIN_LABELS[o]}</option>)}
              </Select>
            </F>
            <F label={tr('Fornitore del consenso (facoltativo)')} error={errorOf('consensoMarketingFornitoreId')}>
              <Select value={form.consensoMarketingFornitoreId || ''} onChange={(e) => setF('consensoMarketingFornitoreId', e.target.value ? Number(e.target.value) : null)}>
                <option value="">—</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </F>
            {!form.consensoMarketing
              ? <p role="status" className="col-span-full text-amber-800">{tr('Il consenso marketing non è più dato: questi dati restano scritti nella scheda, ma non valgono.')}</p>
              : renewed
                ? <p role="status" className="col-span-full text-amber-800">{tr('Sono i dati del consenso di prima: se è un consenso nuovo, aggiornali.')}</p>
                : (!form.consensoMarketingData || !form.consensoMarketingOrigine) && <p role="status" className="col-span-full text-amber-800">{tr('Mancano data o origine del consenso: servono a dimostrarlo.')}</p>}
          </fieldset>
        )}
      </Block>

      {/* Dati chiesti solo da alcune PDA: chiusi finché non servono, o finché il browser rifiuta un campo (da chiusi non può mostrare perché) */}
      <details ref={moreRef} onInvalidCapture={(e) => { e.currentTarget.open = true; }} className="group border-t border-line">
        <summary className="cursor-pointer list-none px-4 py-2.5 bg-head text-sm font-semibold text-slate-900 flex items-center gap-1.5 group-open:border-b group-open:border-line">
          <ChevronDown className="w-4 h-4 transition group-open:rotate-180" aria-hidden="true" /> {tr('Altri dati')}
          {otherSectionErrors.length > 0 && (
            <span className="ml-2 rounded-full bg-rose-100 border border-rose-300 px-2 py-0.5 text-xs font-semibold text-rose-800">
              {tr('{{n}} da verificare', { n: otherSectionErrors.length })}
            </span>
          )}
        </summary>
        <div className="p-4 grid grid-cols-1 @min-[26rem]:grid-cols-2 @min-[42rem]:grid-cols-4 gap-3">
          <div>
            <F label={tr('Telefono fisso')} badge={<ValidationBadge value={form[k.tel]} isValid={validatePhone(form[k.tel])} />} error={errorOf(k.tel)}>
              <Input placeholder={EXAMPLE.telefono} value={form[k.tel] || ''} onChange={(e) => setF(k.tel, e.target.value)} className={tone(k.tel, form[k.tel], validatePhone(form[k.tel]))} />
            </F>
            {shared('telefonoFisso', 'telAziendale')}
          </div>
          <div>
            <F label="PEC" badge={<ValidationBadge value={form.pec} isValid={validatePEC(form.pec)} invalidText={!validateEmail(form.pec) ? tr('Non valida') : tr('Non è una PEC')} />} error={errorOf('pec')}>
              <Input type="email" placeholder={EXAMPLE.pec} value={form.pec || ''} onChange={(e) => setF('pec', e.target.value)} className={tone('pec', form.pec, validatePEC(form.pec))} />
            </F>
            {shared('pec')}
          </div>
          <F label={tr('Come è stato contattato')} hint={tr('Proposto nelle nuove pratiche: lì si può cambiare.')} error={errorOf('modalitaContatto')}>
            <Select value={form.modalitaContatto || ''} onChange={(e) => setF('modalitaContatto', e.target.value)}>
              <option value="">—</option><option value="APPUNTAMENTO">{tr('Appuntamento')}</option><option value="PORTA_A_PORTA">{tr('Porta a porta')}</option><option value="CONTATTO_CLIENTE">{tr('Contattato dal cliente')}</option>
            </Select>
          </F>
          <div className="self-center">
            {check(tr('Richiesta di esecuzione anticipata'), 'rinunciaRipensamento')}
            <p className="mt-1 text-xs text-muted">{tr('Proposta nelle nuove pratiche. Non toglie il ripensamento.')}</p>
          </div>
          <F label={tr('Orario per la telefonata di conferma')} error={errorOf('fasciaOrariaQc')}>
            <Select value={form.fasciaOrariaQc || ''} onChange={(e) => setF('fasciaOrariaQc', e.target.value)}>
              <option value="">—</option>
              <option value="MATTINA">{tr('Lun-ven fino alle 12')}</option>
              <option value="CENTRALE">{tr('Lun-ven dalle 12 alle 16')}</option>
              <option value="POMERIGGIO">{tr('Lun-ven dopo le 16')}</option>
              {form.fasciaOrariaQc && !['MATTINA', 'CENTRALE', 'POMERIGGIO'].includes(form.fasciaOrariaQc) && <option value={form.fasciaOrariaQc}>{form.fasciaOrariaQc}</option>}
            </Select>
          </F>
          {isPriv ? (
            <>
              <F label={tr('Tipo di abitazione')} error={errorOf('tipoAbitazione')}>
                <Select value={form.tipoAbitazione || ''} onChange={(e) => setF('tipoAbitazione', e.target.value)}>
                  <option value="">—</option><option value="CONDOMINIO">{tr('In condominio')}</option><option value="CASA_INDIPENDENTE">{tr('Casa indipendente')}</option>
                </Select>
              </F>
              <F label={tr('Cittadinanza')} error={errorOf('cittadinanza')}><Input placeholder={EXAMPLE.cittadinanza} value={form.cittadinanza || ''} onChange={(e) => setF('cittadinanza', e.target.value.toUpperCase())} /></F>
              <F label={tr('N. permesso di soggiorno')} error={errorOf('permessoSoggiornoNum')}><Input placeholder={EXAMPLE.permesso} value={form.permessoSoggiornoNum || ''} onChange={(e) => setF('permessoSoggiornoNum', e.target.value)} /></F>
              <F label={tr('Scadenza permesso')} badge={<ValidationBadge value={form.permessoSoggiornoScad} isValid={permScadStatus.ok} invalidText={tr('Scaduto')} />} error={errorOf('permessoSoggiornoScad')}>
                <Input type="date" value={form.permessoSoggiornoScad || ''} onChange={(e) => setF('permessoSoggiornoScad', e.target.value)} className={tone('permessoSoggiornoScad', form.permessoSoggiornoScad, permScadStatus.ok)} />
              </F>
              {permessoRequired && (
                <div className="col-span-full">
                  <AttachmentBox
                    clientId={clientId}
                    title={tr('Permesso di soggiorno')}
                    items={permessiDocs}
                    uploadCategory="PERMESSO_SOGGIORNO"
                    allowedCategories={['PERMESSO_SOGGIORNO']}
                    required
                    requiredReason={tr('Obbligatorio con numero permesso indicato o cittadinanza extra-UE')}
                    onChanged={onMediaChanged}
                  />
                </div>
              )}
              {Boolean(form.vulnerabileFlag) && (
                <F label={tr('Motivo vulnerabilità')} className="@min-[26rem]:col-span-2" error={errorOf('vulnerabileMotivo')}>
                  <Input value={form.vulnerabileMotivo || ''} onChange={(e) => setF('vulnerabileMotivo', e.target.value)} />
                </F>
              )}
              {Boolean(form.delegatoFlag) && (
                <>
                  <F label={tr('Nome delegato / tutore')} error={errorOf('delegatoNome')}><Input value={form.delegatoNome || ''} onChange={(e) => setF('delegatoNome', e.target.value.toUpperCase())} /></F>
                  <F label={tr('CF delegato')} badge={<ValidationBadge value={form.delegatoCf} isValid={validateCF(form.delegatoCf).ok} />} error={errorOf('delegatoCf')}><Input value={form.delegatoCf || ''} onChange={(e) => setF('delegatoCf', e.target.value.toUpperCase())} className={`${tone('delegatoCf', form.delegatoCf, validateCF(form.delegatoCf).ok)} font-mono`} /></F>
                  <F label={tr('Relazione delegato')} error={errorOf('delegatoRelazione')}><Input value={form.delegatoRelazione || ''} onChange={(e) => setF('delegatoRelazione', e.target.value)} /></F>
                  <F label={tr('N. doc. delegato')} error={errorOf('delegatoDocNum')}><Input value={form.delegatoDocNum || ''} onChange={(e) => setF('delegatoDocNum', e.target.value.toUpperCase())} className="font-mono" /></F>
                  <div className="col-span-full">
                    <AttachmentBox
                      clientId={clientId}
                      title={tr('Delega / titolo immobile')}
                      items={delegheDocs}
                      uploadCategory="DELEGA_TITOLO_IMMOBILE"
                      allowedCategories={['DELEGA_TITOLO_IMMOBILE']}
                      required
                      requiredReason={tr('Obbligatorio quando firma un delegato o tutore')}
                      onChanged={onMediaChanged}
                    />
                  </div>
                </>
              )}
            </>
          ) : isCondo ? (
            <>
              <F label={tr('Codice SDI')} badge={<ValidationBadge value={form.sdi} isValid={validateSDI(form.sdi)} />} error={errorOf('sdi')}>
                <Input maxLength={7} placeholder={EXAMPLE.sdi} value={form.sdi || ''} onChange={(e) => setF('sdi', e.target.value.toUpperCase())} className={`${tone('sdi', form.sdi, validateSDI(form.sdi))} font-mono`} />
              </F>
              <F label={tr('Regime IVA')} error={errorOf('regimeIva')}>
                <Select value={form.regimeIva || 'ORDINARIA_22'} onChange={(e) => setF('regimeIva', e.target.value)}>
                  <option value="ORDINARIA_22">{tr('Ordinaria 22%')}</option><option value="AGEVOLATA_10">{tr('Agevolata 10%')}</option><option value="ESENTE">{tr('Esente')}</option>
                </Select>
              </F>
              <F label={tr('Residenza amministratore: via')} className="@min-[42rem]:col-span-2" error={errorOf('rappResVia')}>
                <AddressSearch placeholder={EXAMPLE.via} value={{ via: form.rappResVia, civico: form.rappResCiv, cap: form.rappResCap, comune: form.rappResComune, provincia: form.rappResProv }} onVia={(v) => setF('rappResVia', v)}
                  onPick={(a: AddressValue) => setForm((p) => ({ ...p, rappResVia: a.via, rappResCiv: a.civico, rappResCap: a.cap, rappResComune: a.comune, rappResProv: a.provincia }))} />
              </F>
              <F label={tr('Residenza amministratore: civico')} error={errorOf('rappResCiv')}><Input placeholder={EXAMPLE.civico} value={form.rappResCiv || ''} onChange={(e) => setF('rappResCiv', e.target.value)} /></F>
              <F label={tr('Residenza amministratore: CAP')} badge={<ValidationBadge value={form.rappResCap} isValid={capValid(form.rappResCap, form.rappResProv)} invalidText={tr('CAP non coerente')} />} error={errorOf('rappResCap')}>
                <Input maxLength={5} placeholder={EXAMPLE.cap} value={form.rappResCap || ''} onChange={(e) => setF('rappResCap', e.target.value)} className={`${tone('rappResCap', form.rappResCap, capValid(form.rappResCap, form.rappResProv))} font-mono`} />
              </F>
              <F label={tr('Residenza amministratore: comune e provincia')} badge={<ValidationBadge value={form.rappResProv || form.rappResComune} isValid={placeValid('rappRes', form.rappResProv)} validText={placeChecks.rappRes?.known ? tr('Comune ISTAT verificato') : tr('Valido')} invalidText={placeBadText('rappRes', form.rappResProv)} />} className="@min-[42rem]:col-span-2" error={errorOf('rappResComune') || errorOf('rappResProv')}>
                <div className="flex gap-1">
                  <div className="flex-1">
                    <ComuneAutocomplete aria-label={tr('Comune')} value={form.rappResComune || ''} onChange={(v) => setF('rappResComune', v)} onSelect={(c) => setForm((p) => ({ ...p, rappResComune: c.nome, rappResProv: c.prov }))} />
                  </div>
                  <Input maxLength={2} aria-label={tr('Provincia')} placeholder={EXAMPLE.provincia} value={form.rappResProv || ''} onChange={(e) => setF('rappResProv', e.target.value.toUpperCase())} className={`w-14 text-center ${tone('rappResProv', form.rappResProv, placeValid('rappRes', form.rappResProv))}`} />
                </div>
              </F>
            </>
          ) : (
            <>
              <F label={tr('Forma giuridica')} error={errorOf('formaGiuridica')}>
                <Select value={form.formaGiuridica || ''} onChange={(e) => setF('formaGiuridica', e.target.value)}>
                  <option value="">—</option><option value="DITTA_IND">{tr('Ditta individuale')}</option><option value="SRL_SPA">{tr('SRL / SPA')}</option><option value="SNC_SAS">{tr('SNC / SAS')}</option><option value="ASS_ENTE">{tr('Associazione / Ente')}</option>
                  {form.formaGiuridica === 'CONDOMINIO' && <option value="CONDOMINIO">{tr('Condominio')}</option>}
                </Select>
              </F>
              <F label={tr('C.F. azienda')} badge={<ValidationBadge value={form.cfAzienda} isValid={(form.cfAzienda || '').trim().length === 11 ? validatePIVA(form.cfAzienda).ok : validateCF(form.cfAzienda).ok} />} error={errorOf('cfAzienda')}>
                <Input placeholder={EXAMPLE.cfAzienda} value={form.cfAzienda || ''} onChange={(e) => setF('cfAzienda', e.target.value.toUpperCase())} className={`${tone('cfAzienda', form.cfAzienda, (form.cfAzienda || '').trim().length === 11 ? validatePIVA(form.cfAzienda).ok : validateCF(form.cfAzienda).ok)} font-mono`} />
              </F>
              <F label={tr('Codice ATECO')} badge={<ValidationBadge value={form.ateco} isValid={validateATECO(form.ateco)} />} error={errorOf('ateco')}>
                <Input placeholder={EXAMPLE.ateco} value={form.ateco || ''} onChange={(e) => setF('ateco', e.target.value)} className={tone('ateco', form.ateco, validateATECO(form.ateco))} />
              </F>
              <F label={tr('Codice SDI')} badge={<ValidationBadge value={form.sdi} isValid={validateSDI(form.sdi)} />} error={errorOf('sdi')}>
                <Input maxLength={7} placeholder={EXAMPLE.sdi} value={form.sdi || ''} onChange={(e) => setF('sdi', e.target.value.toUpperCase())} className={`${tone('sdi', form.sdi, validateSDI(form.sdi))} font-mono`} />
              </F>
              <div>
                <F label={tr('Referente operativo')} error={errorOf('referenteOperativo')}><Input value={form.referenteOperativo || ''} onChange={(e) => setF('referenteOperativo', e.target.value.toUpperCase())} /></F>
                {shared('referenteOperativo')}
              </div>
              <F label={tr('Residenza del rappresentante: via')} className="@min-[42rem]:col-span-2" error={errorOf('rappResVia')}>
                <AddressSearch placeholder={EXAMPLE.via} value={{ via: form.rappResVia, civico: form.rappResCiv, cap: form.rappResCap, comune: form.rappResComune, provincia: form.rappResProv }} onVia={(v) => setF('rappResVia', v)}
                  onPick={(a: AddressValue) => setForm((p) => ({ ...p, rappResVia: a.via, rappResCiv: a.civico, rappResCap: a.cap, rappResComune: a.comune, rappResProv: a.provincia }))} />
              </F>
              <F label={tr('Residenza del rappresentante: civico')} error={errorOf('rappResCiv')}><Input placeholder={EXAMPLE.civico} value={form.rappResCiv || ''} onChange={(e) => setF('rappResCiv', e.target.value)} /></F>
              <F label={tr('Residenza del rappresentante: CAP')} badge={<ValidationBadge value={form.rappResCap} isValid={capValid(form.rappResCap, form.rappResProv)} invalidText={tr('CAP non coerente')} />} error={errorOf('rappResCap')}>
                <Input maxLength={5} placeholder={EXAMPLE.cap} value={form.rappResCap || ''} onChange={(e) => setF('rappResCap', e.target.value)} className={`${tone('rappResCap', form.rappResCap, capValid(form.rappResCap, form.rappResProv))} font-mono`} />
              </F>
              <F label={tr('Residenza del rappresentante: comune e provincia')} badge={<ValidationBadge value={form.rappResProv || form.rappResComune} isValid={placeValid('rappRes', form.rappResProv)} validText={placeChecks.rappRes?.known ? tr('Comune ISTAT verificato') : tr('Valido')} invalidText={placeBadText('rappRes', form.rappResProv)} />} className="@min-[42rem]:col-span-2" error={errorOf('rappResComune') || errorOf('rappResProv')}>
                <div className="flex gap-1">
                  <div className="flex-1">
                    <ComuneAutocomplete aria-label={tr('Comune')} value={form.rappResComune || ''} onChange={(v) => setF('rappResComune', v)} onSelect={(c) => setForm((p) => ({ ...p, rappResComune: c.nome, rappResProv: c.prov }))} />
                  </div>
                  <Input maxLength={2} aria-label={tr('Provincia')} placeholder={EXAMPLE.provincia} value={form.rappResProv || ''} onChange={(e) => setF('rappResProv', e.target.value.toUpperCase())} className={`w-14 text-center ${tone('rappResProv', form.rappResProv, placeValid('rappRes', form.rappResProv))}`} />
                </div>
              </F>
              <F label={tr('Settore / attività')} error={errorOf('settoreMerceologico')}><Input placeholder={EXAMPLE.settore} value={form.settoreMerceologico || ''} onChange={(e) => setF('settoreMerceologico', e.target.value)} /></F>
              <F label={tr('Regime IVA')} error={errorOf('regimeIva')}>
                <Select value={form.regimeIva || 'ORDINARIA_22'} onChange={(e) => setF('regimeIva', e.target.value)}>
                  <option value="ORDINARIA_22">{tr('Ordinaria 22%')}</option><option value="AGEVOLATA_10">{tr('Agevolata 10%')}</option><option value="ESENTE">{tr('Esente')}</option>
                </Select>
              </F>
            </>
          )}
        </div>
        <div className="px-4 pb-4 grid grid-cols-1 @min-[26rem]:grid-cols-2 @min-[42rem]:grid-cols-4 gap-2">
          {isPriv ? (
            <>
              {check(tr('Tessera sanitaria disponibile'), 'tesseraSanitariaFlag')}
              {check(tr('Cliente vulnerabile'), 'vulnerabileFlag')}
              {check(tr('Bonus sociale attivo'), 'bonusSocialeFlag')}
              {check(tr('Firma un delegato / tutore'), 'delegatoFlag')}
            </>
          ) : isCondo ? (
            <>
              {check(tr('Accise agevolate'), 'acciseAgevolate')}
            </>
          ) : (
            <>
              {check(tr('Accise agevolate'), 'acciseAgevolate')}
              {check(tr('Timbro aziendale disponibile'), 'timbroDisponibile')}
            </>
          )}
        </div>
      </details>

      <TagInput value={form.tags} onChange={(v) => setF('tags', v)} />

      <Field className="border-t border-line p-4" label={tr('Note')}>
        <Textarea rows={2} placeholder={EXAMPLE.note} value={form.notes || ''} onChange={(e) => setF('notes', e.target.value)} />
      </Field>

      {/* Fissa in fondo allo schermo, solo quando c'è qualcosa da salvare */}
      {(dirty || saving) && (
        <div data-toast-above className="sticky bottom-0 px-4 py-3 rounded-b-[7px] border-t bg-amber-50 border-amber-200 flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-amber-900 font-medium">{tr('Modifiche non salvate')}</span>
          <Button onClick={() => { setFieldErr(null); setRenewed(false); onReset(); }} disabled={saving}>{tr('Annulla modifiche')}</Button>
          <Button type="submit" variant="primary" loading={saving} icon={<Save className="w-4 h-4" />}>
            {saving ? tr('Salvataggio…') : tr('Salva')}
          </Button>
        </div>
      )}
    </form>
  );
}
