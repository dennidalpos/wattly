import React, { useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import {
  distributorFromPod, validateCAPForProv, validateGasProfile, validatePDR, validatePOD,
  validatePositiveNumber, validateProv, validateRemi
} from '@shared/validators';
import { missingSupply } from '@shared/missing-data';
import { api, ApiError, fieldErrorOf, type FieldError } from '../../api/client';
import { MapButton } from '../../components/address/AddressMap';
import { AttachmentBox } from '../../components/files/Attachments';
import { CommodityBadge } from '../../components/records/CommodityBadge';
import { AddressSearch } from '../../components/address/AddressSearch';
import { ComuneAutocomplete } from '../../components/address/ComuneAutocomplete';
import { DistributorSelect } from '../../components/records/DistributorSelect';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { missingLabels, useConfirmMissing } from '../../components/records/useConfirmMissing';
import { fieldToneClass, ValidationBadge } from '../../components/records/ValidationBadge';
import { Checkbox, Button, EmptyState, Field, fieldErrorClass, IconButton, Input, Select, SidePanel, Textarea, useFormSnapshot, usePanelClose, useToast, cardClass } from '../../components/ui';
import { EXAMPLE } from '../../lib/examples';
import { fmtNumber } from '../../lib/format';
import { tr } from '../../i18n';

type Row = Record<string, any>;

/** Campi del modulo: quelli comuni e quelli della sola luce o del solo gas. */
const COMMON_KEYS = ['code', 'fornitoreAttuale', 'mercatoAttuale', 'tipologiaCliente', 'consumoAnnuo', 'spesaAnnua', 'distributore', 'titoloImmobile', 'catastoFoglio', 'catastoParticella', 'catastoSubalterno', 'notes'];
const LUCE_KEYS = ['potenzaImpegnataKw', 'potenzaDisponibileKw', 'tensione', 'fasi'];
const GAS_KEYS = ['gasRemi', 'gasMatricola', 'gasProfiloPrelievo', 'gasLettura'];
/** Usi del gas, con le stesse voci della Scheda raccolta dati. */
const GAS_USES: Array<[string, string]> = [['risc', tr('Riscaldamento')], ['cottura', tr('Cottura')], ['acqua', tr('Acqua calda')], ['tec', tr('Uso tecnologico')], ['proc', tr('Processo produttivo')]];
const gasUsesOf = (json: unknown): Row => {
  let saved: Row = {};
  try { saved = JSON.parse(String(json || '{}')) || {}; } catch { /* valore illeggibile: nessun uso */ }
  return Object.fromEntries(GAS_USES.map(([k]) => [k, Boolean(saved[k])]));
};
/** Tipi di utenza: quelli del solo gas non si propongono per la luce (uno già salvato resta visibile). */
const USE_TYPES: Array<[string, string]> = [['dom_res', tr('Domestico residente')], ['non_res', tr('Domestico non residente')], ['pertinenza', tr('Pertinenza o altri usi CF')], ['bta', tr('Business BTA o altri usi')], ['condominio', tr('Condominio')]];
const GAS_USE_TYPES: Array<[string, string]> = [['comm', tr('Gas commerciale')], ['ind', tr('Gas industriale')]];
const isGasUse = (v: unknown) => GAS_USE_TYPES.some(([k]) => k === v);
const ADDRESS_KEYS = ['via', 'civico', 'scalaInterno', 'cap', 'comune', 'provincia'];
const BLANK: Row = Object.fromEntries([...COMMON_KEYS, ...LUCE_KEYS, ...GAS_KEYS, ...ADDRESS_KEYS].map((k) => [k, '']));
const EMPTY_SUPPLY: Row = { ...BLANK, commodity: 'LUCE', tipologiaCliente: 'dom_res', mercatoAttuale: 'LIBERO', tensione: 'BT_230', fasi: 'MONOFASE', titoloImmobile: 'PROPRIETARIO', sameAddress: true, gasUsi: gasUsesOf(null) };

/** Stessa regola del server (services/clients/address.ts): un'utenza con una sua via, o in un altro comune, non segue la residenza. */
const followsMain = (sp: Row, client: Row) =>
  Boolean(sp.indirizzoUgualePrincipale) && !(sp.via || '').trim() && (!(sp.comune || '').trim() || sp.comune.trim().toUpperCase() === (client.residenzaComune || '').trim().toUpperCase());

const toForm = (sp: Row, client: Row): Row => ({
  ...Object.fromEntries(Object.keys(BLANK).map((k) => [k, sp[k] ?? ''])), commodity: sp.commodity, sameAddress: followsMain(sp, client), gasUsi: gasUsesOf(sp.gasUsiJson)
});

/** Dati da salvare: solo i campi della commodity; con l'indirizzo della residenza non se ne tiene una copia che resterebbe vecchia. */
const toPayload = (f: Row): Row => ({
  ...Object.fromEntries([...COMMON_KEYS, ...(f.commodity === 'LUCE' ? LUCE_KEYS : GAS_KEYS)].map((k) => [k, f[k]])),
  ...(f.commodity === 'GAS' ? { gasUsi: f.gasUsi } : {}),
  indirizzoUgualePrincipale: f.sameAddress,
  ...(f.sameAddress ? { via: '', civico: '', cap: '', comune: '', provincia: '' } : Object.fromEntries(ADDRESS_KEYS.map((k) => [k, f[k]])))
});

const addressOf = (sp: Row, client: Row) => {
  const [via, civico, comune, prov] = followsMain(sp, client)
    ? [client.residenzaVia, client.residenzaCiv, client.residenzaComune, client.residenzaProv]
    : [sp.via, sp.civico, sp.comune, sp.provincia];
  return [[via, civico].filter(Boolean).join(' '), comune ? `${comune}${prov ? ` (${prov})` : ''}` : ''].filter(Boolean).join(', ');
};
/** Per la mappa solo con il comune: senza, una virgola nella via farebbe uscire ciò che la segue (anche un nome). */
const mapAddressOf = (sp: Row, client: Row) => (String((followsMain(sp, client) ? client.residenzaComune : sp.comune) || '').trim() ? addressOf(sp, client) : '');

/** Menu a scelta fissa: un valore fuori elenco (dati importati) resta visibile e non si perde salvando. */
function Choice({ value, options, ...rest }: Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'value'> & { value: string; options: Array<[string, string]> }) {
  return (
    <Select {...rest} value={value}>
      {!options.some(([v]) => v === value) && <option value={value}>{value || '—'}</option>}
      {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </Select>
  );
}

/** Dati tecnici dell'utenza richiesti da alcune PDA (opzione tariffaria, codice d'uso, classe contatore). */
function SupplyPdaFields({ sp, onSaved }: { sp: Record<string, any>; onSaved: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const saved = () => ({ opzioneTariffaria: sp.opzioneTariffaria || '', codiceUso: sp.codiceUso || '', gasClasseCalibro: sp.gasClasseCalibro || '' });
  const [v, setV] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // D14: la fotografia si prende all'apertura, così dopo un salvataggio la riapertura non risulta modificata.
  const pdaSnap = useFormSnapshot(`sp-pda-${sp.id}`, v, { enabled: open, scope: `/clienti/${sp.clientId}`, label: tr('Forniture') });
  const { markSaved } = pdaSnap;
  useEffect(() => { if (open) markSaved(); }, [open, markSaved]);
  const isLuce = sp.commodity === 'LUCE';
  const summary = [
    isLuce && sp.potenzaImpegnataKw ? tr('Potenza {{potenza}} kW', { potenza: fmtNumber(sp.potenzaImpegnataKw, 3) }) : '',
    isLuce && sp.opzioneTariffaria ? tr('Opzione {{toLowerCase}}', { toLowerCase: String(sp.opzioneTariffaria).toLowerCase() }) : '',
    sp.codiceUso ? tr('Codice d\'uso {{codiceUso}}', { codiceUso: sp.codiceUso }) : '',
    !isLuce && sp.gasClasseCalibro ? tr('Contatore {{gasClasseCalibro}}', { gasClasseCalibro: sp.gasClasseCalibro }) : ''
  ].filter(Boolean).join(' · ');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await api(`/api/supply-points/${sp.id}`, { method: 'PUT', body: JSON.stringify(isLuce ? { opzioneTariffaria: v.opzioneTariffaria, codiceUso: v.codiceUso } : { codiceUso: v.codiceUso, gasClasseCalibro: v.gasClasseCalibro.toUpperCase() }) });
      setOpen(false);
    } catch (ex) {
      setErr((ex as Error).message);
      return;
    } finally {
      setBusy(false);
    }
    await onSaved();
  };
  if (!open) {
    return (
      <div className="flex items-center justify-between gap-2 pt-1 border-t border-line">
        <span className="text-muted">{summary || tr('Dati per le PDA non indicati')}</span>
        <Button variant="link" onClick={() => { setV(saved()); setOpen(true); }} className="text-sky-700">{tr('Dati per le PDA')}</Button>
      </div>
    );
  }
  return (
    <form onSubmit={save} className="campi-scritti pt-2 border-t border-line grid grid-cols-2 gap-2">
      {isLuce ? (
        <Field label={tr('Opzione tariffaria')}><Select value={v.opzioneTariffaria} onChange={(e) => setV({ ...v, opzioneTariffaria: e.target.value })} >
            <option value="">—</option><option value="MONORARIA">{tr('Monoraria')}</option><option value="BIORARIA">{tr('Bioraria')}</option><option value="MULTIORARIA">{tr('Multioraria (fasce)')}</option>
          </Select>
        </Field>
      ) : (
        <Field label={tr('Classe contatore')}><Input value={v.gasClasseCalibro} onChange={(e) => setV({ ...v, gasClasseCalibro: e.target.value })} placeholder={EXAMPLE.classe}  />
        </Field>
      )}
      <Field label={tr('Codice / categoria d\'uso')}><Input value={v.codiceUso} onChange={(e) => setV({ ...v, codiceUso: e.target.value })} placeholder={isLuce ? tr('Dalla bolletta') : EXAMPLE.codiceUso}  />
      </Field>
      {err && <div className="col-span-2 text-rose-700">{err}</div>}
      <div className="col-span-2 flex justify-end gap-2">
        <Button onClick={() => setOpen(false)} size="xs">{tr('Annulla')}</Button>
        <Button type="submit" disabled={busy} variant="primary" size="xs">{busy ? tr('Salvataggio…') : tr('Salva')}</Button>
      </div>
    </form>
  );
}

/** Scheda cliente → Forniture POD / PDR: elenco con le bollette accanto, utenza nuova o da modificare, dati per le PDA. */
export function ClientSupplyTab({ client, supplyPoints, media, onChanged }: { client: Row; supplyPoints: Row[]; media: Row[]; onChanged: () => Promise<void> | void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const confirmMissing = useConfirmMissing();
  const clientId = Number(client.id);
  const [err, setErr] = useState<FieldError | null>(null);
  const [spForm, setSpForm] = useState<Row>(EMPTY_SUPPLY);
  const [panel, setPanel] = useState<'new' | number | null>(null);
  const [busy, setBusy] = useState(false);
  const [placeOk, setPlaceOk] = useState<{ known: boolean; ok: boolean; expectedProvs: string[] } | null>(null);
  useEffect(() => {
    if (panel === null || spForm.sameAddress || !String(spForm.comune || '').trim()) {
      setPlaceOk(null);
      return;
    }
    let active = true;
    const t = window.setTimeout(() => {
      api<{ places: Record<string, { known: boolean; ok: boolean; expectedProvs: string[] }> }>('/api/utils/validate-places', {
        method: 'POST',
        body: JSON.stringify({ places: [{ key: 'sp', comune: spForm.comune, prov: spForm.provincia }] })
      })
        .then((r) => { if (active) setPlaceOk(r.places?.sp || null); })
        .catch(() => { if (active) setPlaceOk(null); });
    }, 300);
    return () => { active = false; window.clearTimeout(t); };
  }, [panel, spForm.sameAddress, spForm.comune, spForm.provincia]);
  // D14: pannello aperto con dati scritti e non salvati (confronto con il modulo com'era all'apertura)
  const { dirty, markSaved } = useFormSnapshot(`client-${clientId}-sp`, spForm, { enabled: panel !== null, scope: `/clienti/${clientId}`, label: tr('Forniture') });
  const openPanel = (sp: Row | null) => {
    const f = sp ? toForm(sp, client) : EMPTY_SUPPLY;
    setSpForm(f);
    markSaved(f);
    setErr(null);
    setPanel(sp ? sp.id : 'new');
  };
  const closePanel = () => { setPanel(null); setErr(null); };
  const askClose = usePanelClose(dirty, closePanel);
  const set = (patch: object) => { setSpForm((f) => ({ ...f, ...patch })); setErr(null); };
  const errOf = (field: string) => (err?.field === field ? err.text : undefined);
  const isLuce = spForm.commodity === 'LUCE';
  const savedUse = supplyPoints.find((sp) => sp.id === panel)?.tipologiaCliente;
  const codeOk = isLuce ? validatePOD(spForm.code) : validatePDR(spForm.code);
  const podDist = isLuce && codeOk ? distributorFromPod(spForm.code) : null;
  const podDistConflict = Boolean(podDist && spForm.distributore && podDist.toLowerCase() !== String(spForm.distributore).trim().toLowerCase());
  const capOk = validateCAPForProv(spForm.cap, spForm.provincia);
  const provOk = validateProv(spForm.provincia) && (placeOk ? placeOk.ok : true);
  const pImp = Number(spForm.potenzaImpegnataKw);
  const pDisp = Number(spForm.potenzaDisponibileKw);
  const powerCoherent = !(isLuce && String(spForm.potenzaImpegnataKw || '').trim() && String(spForm.potenzaDisponibileKw || '').trim() && Number.isFinite(pImp) && Number.isFinite(pDisp) && pImp > 0 && pDisp > 0 && pDisp < pImp);
  const text = (key: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label} error={errOf(key)}><Input {...props} value={spForm[key]} onChange={(e) => set({ [key]: e.target.value })} className={errOf(key) ? fieldErrorClass : props.className} /></Field>
  );
  const number = (key: string, label: string, placeholder: string, valid = true, invalidText?: string) => (
    <Field label={<>{label}<ValidationBadge value={spForm[key]} isValid={valid} invalidText={invalidText} /></>} error={errOf(key)}>
      <Input type="number" min={0} step="any" placeholder={placeholder} value={spForm[key]} onChange={(e) => set({ [key]: e.target.value })} className={errOf(key) ? fieldErrorClass : fieldToneClass(spForm[key], valid)} />
    </Field>
  );
  const choice = (key: string, label: string, options: Array<[string, string]>) => (
    <Field label={label} error={errOf(key)}><Choice value={spForm[key]} options={options} onChange={(e) => set({ [key]: e.target.value })} /></Field>
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !(await confirmMissing(missingLabels(missingSupply(spForm, client, spForm.sameAddress))))) return;
    const isNew = panel === 'new';
    const send = (confermaVoltura: boolean) => {
      const body = { ...toPayload(spForm), confermaVoltura };
      return isNew
        ? api('/api/supply-points', { method: 'POST', body: JSON.stringify({ ...body, commodity: spForm.commodity, clientId }) })
        : api(`/api/supply-points/${panel}`, { method: 'PUT', body: JSON.stringify(body) });
    };
    setErr(null);
    setBusy(true);
    try {
      try {
        await send(false);
      } catch (ex) {
        if (!(ex instanceof ApiError && ex.data.code === 'UTENZA_ALTRA_SCHEDA')) throw ex;
        if (!(await confirm({ title: tr('Fornitura già in un\'altra scheda'), message: tr('{{message}} Se sì, viene aggiunta anche qui e annotata in cronologia.', { message: ex.message }), confirmLabel: tr('Sì, voltura o subentro') }))) throw ex;
        await send(true);
      }
    } catch (ex) {
      setErr(fieldErrorOf(ex));
      return;
    } finally {
      setBusy(false);
    }
    toast.success(isNew ? tr('Fornitura aggiunta.') : tr('Fornitura aggiornata.'));
    closePanel();
    await onChanged();
  };

  const handleDeleteSp = async (spId: number) => {
    if (!(await confirm({ title: tr('Eliminare questa fornitura POD/PDR?'), message: tr('Le pratiche collegate restano, senza fornitura.'), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/supply-points/${spId}`, { method: 'DELETE' });
      toast.success(tr('Fornitura eliminata.'));
    } catch (ex) {
      toast.error(tr('Fornitura non eliminata: {{message}}', { message: (ex as Error).message }));
      return;
    }
    await onChanged();
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => openPanel(null)} variant="primary">
          <Plus className="w-4 h-4" /> {tr('Aggiungi fornitura')}
        </Button>
      </div>

      <SidePanel
        open={panel !== null}
        width="max-w-2xl"
        title={panel === 'new' ? tr('Nuova fornitura') : tr('Modifica fornitura')}
        onClose={askClose}
        footer={
          <>
            <Button onClick={askClose}>{tr('Annulla')}</Button>
            <Button type="submit" form="supply-form" variant="primary" disabled={busy}>{busy ? tr('Salvataggio…') : tr('Salva fornitura')}</Button>
          </>
        }
      >
        <form id="supply-form" onSubmit={handleSave} className="campi-scritti space-y-5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {panel === 'new' && (
              <Field label={tr('Fornitura')}>
                <Select value={spForm.commodity} onChange={(e) => set({ commodity: e.target.value, ...(e.target.value === 'LUCE' && isGasUse(spForm.tipologiaCliente) ? { tipologiaCliente: '' } : {}) })}>
                  <option value="LUCE">{tr('LUCE (POD)')}</option><option value="GAS">{tr('GAS (PDR)')}</option>
                </Select>
              </Field>
            )}
            <div>
              <Field label={<>{panel === 'new' ? tr('Codice POD / PDR') : isLuce ? tr('Codice POD') : tr('Codice PDR')}<ValidationBadge value={spForm.code} isValid={codeOk} validText={podDist ? tr('Valido · {{d}}', { d: podDist }) : tr('Valido')} invalidText={isLuce ? tr('POD non valido') : tr('PDR non valido')} /></>} error={errOf('code')}>
                <Input placeholder={isLuce ? EXAMPLE.pod : EXAMPLE.pdr} value={spForm.code} onChange={(e) => set({ code: e.target.value.toUpperCase() })} className={`font-mono ${errOf('code') ? fieldErrorClass : fieldToneClass(spForm.code, codeOk)}`} />
              </Field>
              {podDistConflict && <p role="status" className="mt-1 text-[11px] text-amber-800">{tr('Il prefisso POD indica {{d}}, diverso dal distributore scelto.', { d: podDist! })}</p>}
            </div>
            {text('fornitoreAttuale', tr('Fornitore attuale'), { placeholder: EXAMPLE.fornitore })}
            {choice('mercatoAttuale', tr('Mercato'), ['LIBERO', 'TUTELA', 'STG', 'VULNERABILE', 'SALVAGUARDIA'].map((v) => [v, tr(v)]))}
            {choice('tipologiaCliente', tr('Tipologia / Uso'), [...USE_TYPES, ...GAS_USE_TYPES.filter(([k]) => !isLuce || k === savedUse)])}
            {number('consumoAnnuo', isLuce ? tr('Consumo annuo (kWh)') : tr('Consumo annuo (Smc)'), isLuce ? EXAMPLE.consumoLuce : EXAMPLE.consumoGas, validatePositiveNumber(spForm.consumoAnnuo), tr('Deve essere > 0'))}
            {number('spesaAnnua', tr('Spesa annua (€)'), EXAMPLE.spesa, validatePositiveNumber(spForm.spesaAnnua), tr('Deve essere > 0'))}
          </div>

          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-slate-900 mb-2">{tr('Indirizzo di fornitura')}</legend>
            <Checkbox checked={spForm.sameAddress} onChange={(e) => set({ sameAddress: e.target.checked })} className="font-medium text-slate-700">
              {client.clientType === 'PRIVATE' ? tr('Fornitura allo stesso indirizzo di residenza') : tr('Fornitura allo stesso indirizzo della sede legale')}
            </Checkbox>
            {!spForm.sameAddress && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label={tr('Via')} error={errOf('via')} className="sm:col-span-2">
                  <AddressSearch placeholder={EXAMPLE.via} value={{ via: spForm.via, civico: spForm.civico, cap: spForm.cap, comune: spForm.comune, provincia: spForm.provincia }} onVia={(via) => set({ via })} onPick={set} />
                </Field>
                {text('civico', tr('Civico'), { placeholder: EXAMPLE.civico })}
                {text('scalaInterno', tr('Scala / interno'), { placeholder: EXAMPLE.scalaInterno })}
                <Field label={<>{tr('Comune fornitura')}{placeOk?.known && <ValidationBadge value={spForm.comune} isValid={placeOk.ok} validText={tr('Comune ISTAT verificato')} invalidText={tr('Prov. attesa: {{p}}', { p: placeOk.expectedProvs.join('/') })} />}</>}>
                  <ComuneAutocomplete value={spForm.comune} onChange={(v) => set({ comune: v })} onSelect={(c) => set({ comune: c.nome, provincia: c.prov })} />
                </Field>
                <Field label={<>CAP<ValidationBadge value={spForm.cap} isValid={capOk} invalidText={tr('CAP non coerente')} /></>} error={errOf('cap')}>
                  <Input placeholder={EXAMPLE.cap} maxLength={5} value={spForm.cap} onChange={(e) => set({ cap: e.target.value })} className={`font-mono ${errOf('cap') ? fieldErrorClass : fieldToneClass(spForm.cap, capOk)}`} />
                </Field>
                <Field label={<>{tr('Provincia')}<ValidationBadge value={spForm.provincia} isValid={provOk} invalidText={placeOk && !placeOk.ok ? tr('Non corrisponde al comune') : tr('Non valida')} /></>} error={errOf('provincia')}>
                  <Input placeholder={EXAMPLE.provincia} maxLength={2} value={spForm.provincia} onChange={(e) => set({ provincia: e.target.value.toUpperCase() })} className={`uppercase ${errOf('provincia') ? fieldErrorClass : fieldToneClass(spForm.provincia, provOk)}`} />
                </Field>
              </div>
            )}
          </fieldset>

          <fieldset>
            <legend className="text-sm font-semibold text-slate-900 mb-2">{tr('Dati tecnici')}</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label={tr('Distributore')} error={errOf('distributore')}>
                <DistributorSelect commodity={spForm.commodity} value={spForm.distributore || ''} onChange={(v) => set({ distributore: v })} />
              </Field>
              {isLuce ? (
                <>
                  {number('potenzaImpegnataKw', tr('Potenza impegnata (kW)'), EXAMPLE.potenza, validatePositiveNumber(spForm.potenzaImpegnataKw) && powerCoherent, tr('Controlla potenze'))}
                  {number('potenzaDisponibileKw', tr('Potenza disponibile (kW)'), EXAMPLE.potenzaDisponibile, validatePositiveNumber(spForm.potenzaDisponibileKw) && powerCoherent, tr('Deve essere ≥ impegnata'))}
                  {choice('tensione', tr('Tensione'), [['', '—'], ['BT_230', tr('Bassa tensione 230 V')], ['BT_400', tr('Bassa tensione 400 V')], ['MT', tr('Media tensione')]])}
                  {choice('fasi', tr('Fasi'), [['', '—'], ['MONOFASE', tr('Monofase')], ['TRIFASE', tr('Trifase')]])}
                </>
              ) : (
                <>
                  <Field label={<>{tr('Codice REMI')}<ValidationBadge value={spForm.gasRemi} isValid={validateRemi(spForm.gasRemi)} invalidText={tr('8 caratteri alfanum.')} /></>} error={errOf('gasRemi')}>
                    <Input placeholder={EXAMPLE.remi} maxLength={8} value={spForm.gasRemi} onChange={(e) => set({ gasRemi: e.target.value.toUpperCase() })} className={`font-mono uppercase ${fieldToneClass(spForm.gasRemi, validateRemi(spForm.gasRemi))}`} />
                  </Field>
                  {text('gasMatricola', tr('Matricola contatore'), { placeholder: EXAMPLE.matricola })}
                  <Field label={<>{tr('Profilo di prelievo')}<ValidationBadge value={spForm.gasProfiloPrelievo} isValid={validateGasProfile(spForm.gasProfiloPrelievo)} invalidText={tr('Es. C3E1')} /></>} error={errOf('gasProfiloPrelievo')}>
                    <Input placeholder={EXAMPLE.profilo} value={spForm.gasProfiloPrelievo} onChange={(e) => set({ gasProfiloPrelievo: e.target.value.toUpperCase() })} className={`uppercase ${fieldToneClass(spForm.gasProfiloPrelievo, validateGasProfile(spForm.gasProfiloPrelievo))}`} />
                  </Field>
                  {text('gasLettura', tr('Lettura contatore'), { placeholder: EXAMPLE.lettura })}
                </>
              )}
            </div>
            {!isLuce && (
              <div role="group" aria-label={tr('Usi del gas')} className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="font-medium text-slate-700">{tr('Usi del gas')}</span>
                {GAS_USES.map(([k, label]) => (
                  <Checkbox key={k} checked={spForm.gasUsi[k]} onChange={(e) => set({ gasUsi: { ...spForm.gasUsi, [k]: e.target.checked } })} className="text-slate-700">
                    {label}
                  </Checkbox>
                ))}
              </div>
            )}
          </fieldset>

          <fieldset>
            <legend className="text-sm font-semibold text-slate-900 mb-2">{tr('Immobile e catasto')}</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {choice('titoloImmobile', tr('Titolo sull\'immobile'), [['', '—'], ['PROPRIETARIO', tr('Proprietario')], ['AFFITTO', tr('Affitto')], ['COMODATO', tr('Comodato')], ['USUFRUTTO', tr('Usufrutto')], ['ALTRO', tr('Altro')]])}
              {text('catastoFoglio', tr('Foglio'), { placeholder: EXAMPLE.foglio })}
              {text('catastoParticella', tr('Particella'), { placeholder: EXAMPLE.particella })}
              {text('catastoSubalterno', tr('Subalterno'), { placeholder: EXAMPLE.subalterno })}
            </div>
          </fieldset>

          <Field label={tr('Note')}><Textarea rows={2} placeholder={EXAMPLE.note} value={spForm.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
          {/* In fondo, vicino al pulsante: anche quando il campo indicato è più su e non si vede */}
          {err && <div role="alert" className="text-rose-700 font-medium">{err.text}</div>}
        </form>
      </SidePanel>

      {supplyPoints.length === 0 && (
        <div className={cardClass}><EmptyState title={tr('Ancora nessuna fornitura')} description={tr('Aggiungi il POD o il PDR: serve per la PDA e per la pratica.')} /></div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {supplyPoints.map((sp, spIdx) => (
          <div key={sp.id} className={`${cardClass} px-4 pb-4 space-y-2 text-xs`}>
            <div className="flex items-center justify-between -mx-4 mb-3 px-4 py-2 bg-head border-b border-line rounded-t-[7px]">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-muted tabular-nums">#{spIdx + 1}</span>
                <CommodityBadge commodity={sp.commodity} />
                <span className="font-mono font-semibold text-sm text-slate-900">{sp.code || tr('Codice da inserire')}</span>
              </div>
              <div className="flex items-center gap-1">
              <IconButton onClick={() => openPanel(sp)} title={tr('Modifica')} label={tr('Modifica la fornitura {{code}}', { code: sp.code || tr(sp.commodity) })}><Pencil className="w-4 h-4" /></IconButton>
              <IconButton onClick={() => handleDeleteSp(sp.id)} title={tr('Elimina')} label={tr('Elimina la fornitura {{code}}', { code: sp.code || tr(sp.commodity) })} danger><Trash2 className="w-4 h-4" /></IconButton>
              </div>
            </div>
            <div className="text-slate-600 grid grid-cols-2 gap-1">
              <div>{tr('Fornitore attuale:')} <span className="font-medium text-slate-800">{sp.fornitoreAttuale || '—'}</span></div>
              <div>{tr('Mercato:')} <span className="font-medium text-slate-800">{sp.mercatoAttuale ? tr(sp.mercatoAttuale) : '—'}</span></div>
              <div>{tr('Consumo:')} <span className="font-medium">{sp.consumoAnnuo ? fmtNumber(Number(sp.consumoAnnuo), 2) : '—'}</span></div>
              <div>{tr('Indirizzo:')} <span className="font-medium">{addressOf(sp, client) || '—'}</span> <MapButton address={mapAddressOf(sp, client)} /></div>
            </div>
            {sp.notes && <div className="text-muted italic">{sp.notes}</div>}
            <SupplyPdaFields sp={sp} onSaved={onChanged} />
            {(() => {
              const expectedBill = sp.commodity === 'GAS' ? 'BOLLETTA_GAS' : 'BOLLETTA_LUCE';
              const spMedia = media.filter((m) => m.supplyPointId === sp.id);
              const hasClientBill = media.some((m) => !m.supplyPointId && m.category === expectedBill);
              return (
                <AttachmentBox
                  clientId={clientId}
                  title={tr('Bollette')}
                  items={spMedia}
                  uploadCategory={expectedBill}
                  supplyPointId={sp.id}
                  linkedTo={`${tr(sp.commodity === 'GAS' ? 'Gas' : 'Luce')} ${sp.code || tr('senza codice')}`}
                  required={Boolean(String(sp.code || '').trim())}
                  requiredReason={tr('Bolletta obbligatoria per la fornitura')}
                  satisfied={spMedia.length > 0 || hasClientBill}
                  onChanged={onChanged}
                />
              );
            })()}
          </div>
        ))}
      </div>
    </div>
  );
}
