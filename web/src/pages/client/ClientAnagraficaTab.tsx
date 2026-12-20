import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calculator, ChevronDown, Save, Sparkles } from 'lucide-react';
import {
  computeCF, validateATECO, validateCAP, validateCF, validateEmail,
  validateIBAN, validatePIVA, validatePhone, validateProv, validateSDI
} from '@shared/validators';
import { api, ApiError } from '../../api/client';
import { AttachmentBox, ID_DOC_CATEGORIES, ID_DOC_CATEGORY_OF } from '../../components/Attachments';
import { ComuneAutocomplete, type ComuneHit } from '../../components/ComuneAutocomplete';
import { useConfirm } from '../../components/ConfirmDialog';
import { fieldToneClass, ValidationBadge } from '../../components/ValidationBadge';
import { Button, useAllowLeave, useToast } from '../../components/ui';
import { fmtDate } from '../../lib/format';
import { tr } from '../../i18n';

type Row = Record<string, any>;

const INPUT = 'w-full border border-slate-300 rounded-lg px-2.5 py-2';

/** Campo con etichetta (eventuale indicatore di validità accanto). */
function F({ label, badge, className, children }: { label: string; badge?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <label className="block font-bold text-slate-600 mb-1">{label}{badge}</label>
      {children}
    </div>
  );
}

/** Blocco della scheda: titolo, campi e (se c'è) l'allegato originale affiancato. */
function Block({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-t border-slate-200 pt-4 first:border-t-0 first:pt-0">
      <h4 className="font-bold text-slate-800 mb-3">{title}</h4>
      <div className={aside ? 'grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-4 items-start' : ''}>
        <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${aside ? '' : 'md:grid-cols-4'}`}>{children}</div>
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
export function ClientAnagraficaTab({ clientId, form, setForm, dirty, onReset, onSaved, media, onMediaChanged }: {
  clientId: number;
  form: Row;
  setForm: React.Dispatch<React.SetStateAction<Row>>;
  dirty: boolean;
  onReset: () => void;
  onSaved: (client: Row) => void;
  media: Row[];
  onMediaChanged: () => Promise<void> | void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const allowLeave = useAllowLeave();
  const [saving, setSaving] = useState(false);
  const [birthBelfiore, setBirthBelfiore] = useState('');
  /** Fase 22: errore del server mostrato sotto il campo identificativo che l'ha causato (C.F., P.IVA, IBAN…). */
  const [fieldErr, setFieldErr] = useState<{ field: string; text: string } | null>(null);
  const setF = (k: string, v: unknown) => {
    setForm((prev) => ({ ...prev, [k]: v }));
    setFieldErr((fe) => (fe?.field === k ? null : fe));
  };
  const fieldError = (k: string) =>
    fieldErr?.field === k ? <p role="alert" className="mt-1 text-xs font-semibold text-rose-700">{fieldErr.text}</p> : null;
  /** Classe del campo: rosso se il server l'ha rifiutato, altrimenti colore di validità. */
  const tone = (k: string, value: unknown, ok: boolean) =>
    `w-full border rounded-lg px-2.5 py-2 ${fieldErr?.field === k ? 'border-rose-500 bg-rose-50' : fieldToneClass(value as string, ok)}`;

  const handleComputeCf = async () => {
    let belf = birthBelfiore;
    if (!belf && form.birthPlace) {
      const res = await api<{ comune: ComuneHit | null }>(`/api/utils/comuni/by-name?name=${encodeURIComponent(form.birthPlace)}`);
      if (res.comune) {
        belf = res.comune.belf;
        setBirthBelfiore(belf);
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
    setBirthBelfiore(res.belf);
    const comRes = await api<{ comune: ComuneHit | null }>(`/api/utils/comuni/by-belfiore/${encodeURIComponent(res.belf)}`);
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
    setSaving(true);
    try {
      const updated = await api<{ client: Record<string, any> }>(`/api/clients/${clientId}`, {
        method: 'PUT',
        body: JSON.stringify(form)
      });
      onSaved(updated.client);
      toast.success(tr('Anagrafica salvata.'));
    } catch (ex) {
      const errFieldName = ex instanceof ApiError && typeof ex.data.field === 'string' ? ex.data.field : '';
      setFieldErr(errFieldName ? { field: errFieldName, text: (ex as Error).message } : null);
      const dupId = ex instanceof ApiError ? Number(ex.data.duplicateClientId) || 0 : 0;
      if (dupId) {
        if (await confirm({ title: tr('Anagrafica non salvata'), message: tr('{{message}} Le modifiche fatte qui non vengono salvate.', { message: (ex as Error).message }), confirmLabel: tr('Apri la scheda esistente') })) { allowLeave(); navigate(`/clienti/${dupId}`); }
      } else {
        toast.error(tr('Anagrafica non salvata: {{message}}', { message: (ex as Error).message }));
      }
    } finally {
      setSaving(false);
    }
  };

  const isPriv = form.clientType === 'PRIVATE';
  // Per le aziende contatti e documento sono quelli del legale rappresentante / dell'amministrazione
  const k = {
    email: isPriv ? 'email' : 'emailAmm',
    cell: isPriv ? 'cellulare' : 'rappCellulare',
    tel: isPriv ? 'telefonoFisso' : 'telAziendale',
    docTipo: isPriv ? 'docTipo' : 'rappDocTipo',
    docNumero: isPriv ? 'docNumero' : 'rappDocNumero',
    docRilascio: isPriv ? 'docRilascio' : 'rappDocRilascio',
    docScadenza: isPriv ? 'docScadenza' : 'rappDocScadenza'
  };
  const emailVal = isPriv ? form.email : (form.emailAmm || form.email);
  const cellVal = isPriv ? form.cellulare : (form.rappCellulare || form.cellulare);
  const docTipo = form[k.docTipo] || 'CI';
  const idDocs = media.filter((m) => ID_DOC_CATEGORIES.includes(m.category));
  const visure = media.filter((m) => m.category === 'VISURA_CAMERALE');
  const check = (label: string, key: string) => (
    <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={Boolean(form[key])} onChange={(e) => setF(key, e.target.checked)} /> {label}</label>
  );

  return (
    <form onSubmit={saveClient} className="bg-white rounded-xl border border-slate-200 p-5 space-y-5 text-xs">
      <Block title={isPriv ? tr('Cliente') : tr('Azienda')}>
        <F label={tr('Tipo cliente')}>
          <select value={form.clientType || 'PRIVATE'} onChange={(e) => setF('clientType', e.target.value)} className={INPUT}>
            <option value="PRIVATE">{tr('Privato')}</option>
            <option value="BUSINESS">{tr('Azienda / P.IVA')}</option>
            <option value="CONDOMINIUM">{tr('Condominio')}</option>
          </select>
        </F>
        {isPriv ? (
          <>
            <F label={tr('Cognome')}><input value={form.cognome || ''} onChange={(e) => setF('cognome', e.target.value.toUpperCase())} className={INPUT} /></F>
            <F label={tr('Nome')}><input value={form.nome || ''} onChange={(e) => setF('nome', e.target.value.toUpperCase())} className={INPUT} /></F>
            <div>
              <label className="block font-bold text-slate-600 mb-1">{tr('Codice fiscale')}<ValidationBadge value={form.codiceFiscale} isValid={validateCF(form.codiceFiscale).ok} /></label>
              <input value={form.codiceFiscale || ''} onChange={(e) => setF('codiceFiscale', e.target.value.toUpperCase())} aria-invalid={fieldErr?.field === 'codiceFiscale' || undefined} className={`${tone('codiceFiscale', form.codiceFiscale, validateCF(form.codiceFiscale).ok)} font-mono`} />
              {fieldError('codiceFiscale')}
              <div className="mt-1 flex gap-3">
                <button type="button" onClick={handleComputeCf} title={tr('Calcola dal nome e dai dati di nascita')} className="inline-flex items-center gap-0.5 font-bold text-sky-800 hover:underline cursor-pointer"><Calculator className="w-3 h-3" /> {tr('Calcola')}</button>
                <button type="button" onClick={handleDecodeCf} title={tr('Ricava data, sesso e comune di nascita dal codice')} className="inline-flex items-center gap-0.5 font-bold text-amber-800 hover:underline cursor-pointer"><Sparkles className="w-3 h-3" /> {tr('Ricava i dati di nascita')}</button>
              </div>
            </div>
            <F label={tr('Data di nascita')}><input type="date" value={form.birthDate || ''} onChange={(e) => setF('birthDate', e.target.value)} className={INPUT} /></F>
            <F label={tr('Comune di nascita')}>
              <ComuneAutocomplete
                value={form.birthPlace || ''}
                onChange={(v) => { setF('birthPlace', v); setBirthBelfiore(''); }}
                onSelect={(c) => { setBirthBelfiore(c.belf); setForm((p) => ({ ...p, birthPlace: c.nome, birthProv: c.prov })); }}
                className="py-2"
              />
            </F>
            <F label={tr('Prov. nascita')} badge={<ValidationBadge value={form.birthProv} isValid={validateProv(form.birthProv)} />}>
              <input maxLength={2} value={form.birthProv || ''} onChange={(e) => setF('birthProv', e.target.value.toUpperCase())} className={tone('birthProv', form.birthProv, validateProv(form.birthProv))} />
            </F>
            <F label={tr('Sesso')}>
              <select value={form.sesso || ''} onChange={(e) => setF('sesso', e.target.value)} className={INPUT}>
                <option value="">—</option><option value="M">M</option><option value="F">F</option>
              </select>
            </F>
          </>
        ) : (
          <>
            <F label={tr('Ragione sociale')} className="md:col-span-2"><input value={form.ragioneSociale || form.displayName || ''} onChange={(e) => setF('ragioneSociale', e.target.value.toUpperCase())} className={INPUT} /></F>
            <F label={tr('Partita IVA')} badge={<ValidationBadge value={form.partitaIva} isValid={validatePIVA(form.partitaIva).ok} />}>
              <input value={form.partitaIva || ''} onChange={(e) => setF('partitaIva', e.target.value)} aria-invalid={fieldErr?.field === 'partitaIva' || undefined} className={`${tone('partitaIva', form.partitaIva, validatePIVA(form.partitaIva).ok)} font-mono`} />
              {fieldError('partitaIva')}
            </F>
          </>
        )}
      </Block>

      <Block title={tr('Contatti e indirizzo')}>
        <F label={tr('Cellulare')} badge={<ValidationBadge value={cellVal} isValid={validatePhone(cellVal)} />}>
          <input value={(isPriv ? form.cellulare : (form.rappCellulare || form.cellulare)) || ''} onChange={(e) => setF(k.cell, e.target.value)} className={tone(k.cell, cellVal, validatePhone(cellVal))} />
        </F>
        <F label={tr('Email')} badge={<ValidationBadge value={emailVal} isValid={validateEmail(emailVal)} />}>
          <input type="email" value={emailVal || ''} onChange={(e) => setF(k.email, e.target.value)} className={tone(k.email, emailVal, validateEmail(emailVal))} />
        </F>
        <F label={isPriv ? tr('Via di residenza') : tr('Via sede legale')} className="md:col-span-2"><input value={form.residenzaVia || ''} onChange={(e) => setF('residenzaVia', e.target.value.toUpperCase())} className={INPUT} /></F>
        <F label={tr('Civico')}><input value={form.residenzaCiv || ''} onChange={(e) => setF('residenzaCiv', e.target.value)} className={INPUT} /></F>
        <F label="CAP" badge={<ValidationBadge value={form.residenzaCap} isValid={validateCAP(form.residenzaCap)} />}>
          <input maxLength={5} value={form.residenzaCap || ''} onChange={(e) => setF('residenzaCap', e.target.value)} className={`${tone('residenzaCap', form.residenzaCap, validateCAP(form.residenzaCap))} font-mono`} />
        </F>
        <F label={tr('Comune e provincia')} badge={<ValidationBadge value={form.residenzaProv} isValid={validateProv(form.residenzaProv)} />} className="md:col-span-2">
          <div className="flex gap-1">
            <div className="flex-1">
              <ComuneAutocomplete value={form.residenzaComune || ''} onChange={(v) => setF('residenzaComune', v)} onSelect={(c) => setForm((p) => ({ ...p, residenzaComune: c.nome, residenzaProv: c.prov }))} className="py-2" />
            </div>
            <input maxLength={2} aria-label={tr('Provincia')} value={form.residenzaProv || ''} onChange={(e) => setF('residenzaProv', e.target.value.toUpperCase())} className={`w-14 border rounded-lg px-2 py-2 text-center ${fieldToneClass(form.residenzaProv, validateProv(form.residenzaProv))}`} />
          </div>
        </F>
      </Block>

      <Block
        title={isPriv ? tr('Documento d\'identità') : tr('Legale rappresentante e suo documento')}
        aside={<AttachmentBox clientId={clientId} title={tr('Documento originale')} items={idDocs} uploadCategory={ID_DOC_CATEGORY_OF[docTipo] || 'CI_FRONTE_RETRO'} onChanged={onMediaChanged} />}
      >
        {!isPriv && (
          <>
            <F label={tr('Cognome')}><input value={form.rappCognome || ''} onChange={(e) => setF('rappCognome', e.target.value.toUpperCase())} className={INPUT} /></F>
            <F label={tr('Nome')}><input value={form.rappNome || ''} onChange={(e) => setF('rappNome', e.target.value.toUpperCase())} className={INPUT} /></F>
            <F label={tr('Codice fiscale')} badge={<ValidationBadge value={form.rappCf} isValid={validateCF(form.rappCf).ok} />} className="md:col-span-2">
              <input value={form.rappCf || ''} onChange={(e) => setF('rappCf', e.target.value.toUpperCase())} aria-invalid={fieldErr?.field === 'rappCf' || undefined} className={`${tone('rappCf', form.rappCf, validateCF(form.rappCf).ok)} font-mono`} />
              {fieldError('rappCf')}
            </F>
          </>
        )}
        <F label={tr('Tipo')}>
          <select value={docTipo} onChange={(e) => setF(k.docTipo, e.target.value)} className={INPUT}>
            <option value="CI">{tr('Carta d\'identità')}</option><option value="PATENTE">{tr('Patente')}</option><option value="PASSAPORTO">{tr('Passaporto')}</option>
          </select>
        </F>
        <F label={tr('Numero')}><input value={form[k.docNumero] || ''} onChange={(e) => setF(k.docNumero, e.target.value.toUpperCase())} className={`${INPUT} font-mono`} /></F>
        <F label={tr('Rilasciato il')}><input type="date" value={form[k.docRilascio] || ''} onChange={(e) => setF(k.docRilascio, e.target.value)} className={INPUT} /></F>
        <F label={tr('Scade il')}><input type="date" value={form[k.docScadenza] || ''} onChange={(e) => setF(k.docScadenza, e.target.value)} className={INPUT} /></F>
      </Block>

      {!isPriv && (
        <Block title={tr('Visura camerale')} aside={<AttachmentBox clientId={clientId} title={tr('Visura originale')} items={visure} uploadCategory="VISURA_CAMERALE" onChanged={onMediaChanged} />}>
          <F label={tr('Data della visura')}><input type="date" value={form.visuraDate || ''} onChange={(e) => setF('visuraDate', e.target.value)} className={INPUT} /></F>
          <div className="md:col-span-3 flex items-end pb-2">{check(tr('Il referente compare in visura'), 'referenteInVisura')}</div>
        </Block>
      )}

      <Block title={tr('Pagamento')}>
        <F label={tr('Modalità')}>
          <select value={form.modalitaPagamento || 'SDD'} onChange={(e) => setF('modalitaPagamento', e.target.value)} className={INPUT}>
            <option value="SDD">{tr('Addebito su conto (SDD)')}</option><option value="BOLLETTINO">{tr('Bollettino')}</option>
          </select>
        </F>
        <F label="IBAN" badge={<ValidationBadge value={form.iban} isValid={validateIBAN(form.iban).ok} />} className="md:col-span-3">
          <input value={form.iban || ''} onChange={(e) => setF('iban', e.target.value.toUpperCase())} aria-invalid={fieldErr?.field === 'iban' || undefined} className={`${tone('iban', form.iban, validateIBAN(form.iban).ok)} font-mono`} />
          {fieldError('iban')}
        </F>
      </Block>

      {/* Dati chiesti solo da alcune PDA: chiusi finché non servono */}
      <details className="group border-t border-slate-200 pt-4">
        <summary className="cursor-pointer list-none font-bold text-slate-800 inline-flex items-center gap-1">
          <ChevronDown className="w-4 h-4 transition group-open:rotate-180" aria-hidden="true" /> {tr('Altri dati (richiesti da alcune PDA)')}
        </summary>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
          <F label={tr('Telefono fisso')} badge={<ValidationBadge value={form[k.tel]} isValid={validatePhone(form[k.tel])} />}>
            <input value={form[k.tel] || ''} onChange={(e) => setF(k.tel, e.target.value)} className={tone(k.tel, form[k.tel], validatePhone(form[k.tel]))} />
          </F>
          <F label="PEC" badge={<ValidationBadge value={form.pec} isValid={validateEmail(form.pec)} />}>
            <input type="email" value={form.pec || ''} onChange={(e) => setF('pec', e.target.value)} className={tone('pec', form.pec, validateEmail(form.pec))} />
          </F>
          <F label={tr('Come è stato contattato')}>
            <select value={form.modalitaContatto || ''} onChange={(e) => setF('modalitaContatto', e.target.value)} className={INPUT}>
              <option value="">—</option><option value="APPUNTAMENTO">{tr('Appuntamento')}</option><option value="PORTA_A_PORTA">{tr('Porta a porta')}</option><option value="CONTATTO_CLIENTE">{tr('Contattato dal cliente')}</option>
            </select>
          </F>
          <F label={tr('Orario per la telefonata di conferma')}>
            <select value={form.fasciaOrariaQc || ''} onChange={(e) => setF('fasciaOrariaQc', e.target.value)} className={INPUT}>
              <option value="">—</option>
              <option value="MATTINA">{tr('Lun-ven fino alle 12')}</option>
              <option value="CENTRALE">{tr('Lun-ven dalle 12 alle 16')}</option>
              <option value="POMERIGGIO">{tr('Lun-ven dopo le 16')}</option>
              {form.fasciaOrariaQc && !['MATTINA', 'CENTRALE', 'POMERIGGIO'].includes(form.fasciaOrariaQc) && <option value={form.fasciaOrariaQc}>{form.fasciaOrariaQc}</option>}
            </select>
          </F>
          {isPriv ? (
            <>
              <F label={tr('Tipo di abitazione')}>
                <select value={form.tipoAbitazione || ''} onChange={(e) => setF('tipoAbitazione', e.target.value)} className={INPUT}>
                  <option value="">—</option><option value="CONDOMINIO">{tr('In condominio')}</option><option value="CASA_INDIPENDENTE">{tr('Casa indipendente')}</option>
                </select>
              </F>
              <F label={tr('Cittadinanza')}><input value={form.cittadinanza || ''} onChange={(e) => setF('cittadinanza', e.target.value.toUpperCase())} className={INPUT} /></F>
              <F label={tr('N. permesso di soggiorno')}><input value={form.permessoSoggiornoNum || ''} onChange={(e) => setF('permessoSoggiornoNum', e.target.value)} className={INPUT} /></F>
            </>
          ) : (
            <>
              <F label={tr('Forma giuridica')}>
                <select value={form.formaGiuridica || ''} onChange={(e) => setF('formaGiuridica', e.target.value)} className={INPUT}>
                  <option value="">—</option><option value="DITTA_IND">{tr('Ditta individuale')}</option><option value="SRL_SPA">{tr('SRL / SPA')}</option><option value="SNC_SAS">{tr('SNC / SAS')}</option><option value="CONDOMINIO">{tr('Condominio')}</option><option value="ASS_ENTE">{tr('Associazione / Ente')}</option>
                </select>
              </F>
              <F label={tr('C.F. azienda')} badge={<ValidationBadge value={form.cfAzienda} isValid={(form.cfAzienda || '').trim().length === 11 ? validatePIVA(form.cfAzienda).ok : validateCF(form.cfAzienda).ok} />}>
                <input value={form.cfAzienda || ''} onChange={(e) => setF('cfAzienda', e.target.value.toUpperCase())} className={`${tone('cfAzienda', form.cfAzienda, (form.cfAzienda || '').trim().length === 11 ? validatePIVA(form.cfAzienda).ok : validateCF(form.cfAzienda).ok)} font-mono`} />
              </F>
              <F label={tr('Codice ATECO')} badge={<ValidationBadge value={form.ateco} isValid={validateATECO(form.ateco)} />}>
                <input value={form.ateco || ''} onChange={(e) => setF('ateco', e.target.value)} className={tone('ateco', form.ateco, validateATECO(form.ateco))} />
              </F>
              <F label={tr('Codice SDI')} badge={<ValidationBadge value={form.sdi} isValid={validateSDI(form.sdi)} />}>
                <input maxLength={7} value={form.sdi || ''} onChange={(e) => setF('sdi', e.target.value.toUpperCase())} className={`${tone('sdi', form.sdi, validateSDI(form.sdi))} font-mono`} />
              </F>
              <F label={tr('Settore / attività')}><input value={form.settoreMerceologico || ''} onChange={(e) => setF('settoreMerceologico', e.target.value)} className={INPUT} /></F>
              <F label={tr('Regime IVA')}>
                <select value={form.regimeIva || 'ORDINARIA_22'} onChange={(e) => setF('regimeIva', e.target.value)} className={INPUT}>
                  <option value="ORDINARIA_22">{tr('Ordinaria 22%')}</option><option value="AGEVOLATA_10">{tr('Agevolata 10%')}</option><option value="ESENTE">{tr('Esente')}</option>
                </select>
              </F>
            </>
          )}
        </div>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
          {check(tr('Consenso marketing'), 'consensoMarketing')}
          {check(tr('Consenso profilazione'), 'consensoProfilazione')}
          {check(tr('Consenso a terzi'), 'consensoTerzi')}
          {isPriv ? (
            <>
              {check(tr('Cliente vulnerabile'), 'vulnerabileFlag')}
              {check(tr('Firma un delegato / tutore'), 'delegatoFlag')}
            </>
          ) : (
            <>
              {check(tr('Accise agevolate'), 'acciseAgevolate')}
              {check(tr('Timbro aziendale disponibile'), 'timbroDisponibile')}
            </>
          )}
        </div>
      </details>

      <div className="border-t border-slate-200 pt-4">
        <label className="block font-bold text-slate-600 mb-1">{tr('Note')}</label>
        <textarea rows={2} value={form.notes || ''} onChange={(e) => setF('notes', e.target.value)} className={INPUT} />
      </div>

      {/* Barra di salvataggio sempre visibile in fondo quando ci sono modifiche */}
      <div className={`sticky bottom-0 -mx-5 -mb-5 px-5 py-3 rounded-b-xl border-t flex flex-wrap items-center justify-end gap-2 ${dirty ? 'bg-amber-50 border-amber-200' : 'bg-white border-slate-100'}`}>
        {dirty && <span className="mr-auto text-amber-900 font-semibold">{tr('Modifiche non salvate')}</span>}
        {dirty && <Button onClick={onReset} disabled={saving}>{tr('Annulla modifiche')}</Button>}
        <Button type="submit" variant="primary" loading={saving} disabled={!dirty} icon={<Save className="w-4 h-4" />}>
          {saving ? tr('Salvataggio…') : tr('Salva')}
        </Button>
      </div>
    </form>
  );
}
