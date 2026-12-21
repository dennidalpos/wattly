import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { validateCAP, validatePDR, validatePOD, validateProv } from '@shared/validators';
import { api, ApiError } from '../../api/client';
import { AttachmentBox } from '../../components/Attachments';
import { CommodityBadge } from '../../components/CommodityBadge';
import { ComuneAutocomplete } from '../../components/ComuneAutocomplete';
import { useConfirm } from '../../components/ConfirmDialog';
import { fieldToneClass, ValidationBadge } from '../../components/ValidationBadge';
import { Button, EmptyState, Field, fieldErrorClass, IconButton, Input, Select, SidePanel, useFormSnapshot, usePanelClose, useToast, cardClass } from '../../components/ui';
import { tr } from '../../i18n';

type Row = Record<string, any>;

const EMPTY_SUPPLY: Row = { commodity: 'LUCE', code: '', fornitoreAttuale: '', tipologiaCliente: 'dom_res', mercatoAttuale: 'LIBERO', tensione: 'BT_230', fasi: 'MONOFASE', titoloImmobile: 'PROPRIETARIO', indirizzoUgualePrincipale: true };
/** Dati tecnici dell'utenza richiesti da alcune PDA (opzione tariffaria, codice d'uso, classe contatore). */
function SupplyPdaFields({ sp, onSaved }: { sp: Record<string, any>; onSaved: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const saved = () => ({ opzioneTariffaria: sp.opzioneTariffaria || '', codiceUso: sp.codiceUso || '', gasClasseCalibro: sp.gasClasseCalibro || '' });
  const [v, setV] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // D14: la fotografia si prende all'apertura, così dopo un salvataggio la riapertura non risulta modificata.
  const pdaSnap = useFormSnapshot(`sp-pda-${sp.id}`, v, { enabled: open, scope: `/clienti/${sp.clientId}`, label: tr('Utenze') });
  useEffect(() => { if (open) pdaSnap.markSaved(); }, [open]);
  const isLuce = sp.commodity === 'LUCE';
  const summary = [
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
      await onSaved();
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!open) {
    return (
      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200">
        <span className="text-muted">{summary || tr('Dati per le PDA non indicati')}</span>
        <button type="button" onClick={() => { setV(saved()); setOpen(true); }} className="text-sky-700 font-bold hover:underline cursor-pointer">{tr('Dati per le PDA')}</button>
      </div>
    );
  }
  return (
    <form onSubmit={save} className="pt-2 border-t border-slate-200 grid grid-cols-2 gap-2">
      {isLuce ? (
        <Field label={tr('Opzione tariffaria')}><Select value={v.opzioneTariffaria} onChange={(e) => setV({ ...v, opzioneTariffaria: e.target.value })} >
            <option value="">—</option><option value="MONORARIA">{tr('Monoraria')}</option><option value="BIORARIA">{tr('Bioraria')}</option><option value="MULTIORARIA">{tr('Multioraria (fasce)')}</option>
          </Select>
        </Field>
      ) : (
        <Field label={tr('Classe contatore')}><Input value={v.gasClasseCalibro} onChange={(e) => setV({ ...v, gasClasseCalibro: e.target.value })} placeholder={tr('Es. G4')}  />
        </Field>
      )}
      <Field label={tr('Codice / categoria d\'uso')}><Input value={v.codiceUso} onChange={(e) => setV({ ...v, codiceUso: e.target.value })} placeholder={isLuce ? tr('Dalla bolletta') : tr('Es. C1')}  />
      </Field>
      {err && <div className="col-span-2 text-rose-700">{err}</div>}
      <div className="col-span-2 flex justify-end gap-2">
        <Button onClick={() => setOpen(false)} size="xs">{tr('Annulla')}</Button>
        <Button type="submit" disabled={busy} variant="primary" size="xs">{busy ? tr('Salvataggio…') : tr('Salva')}</Button>
      </div>
    </form>
  );
}

/** Scheda cliente → Utenze POD / PDR: elenco con le bollette accanto, nuova utenza, dati per le PDA. */
export function ClientSupplyTab({ clientId, supplyPoints, media, onChanged }: { clientId: number; supplyPoints: Row[]; media: Row[]; onChanged: () => Promise<void> | void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [spCodeErr, setSpCodeErr] = useState('');
  const [spForm, setSpForm] = useState<Row>(EMPTY_SUPPLY);
  const [showSpForm, setShowSpForm] = useState(false);
  // D14: "Aggiungi utenza" aperto con dati scritti e non salvati (confronto con il modulo vuoto)
  const closeSpForm = () => { setShowSpForm(false); setSpForm(EMPTY_SUPPLY); setSpCodeErr(''); };
  const { dirty } = useFormSnapshot(`client-${clientId}-new-sp`, spForm, { enabled: showSpForm, scope: `/clienti/${clientId}`, label: tr('Utenze') });
  const askClose = usePanelClose(dirty, closeSpForm);

  const handleAddSp = async (e: React.FormEvent) => {
    e.preventDefault();
    const send = (confermaVoltura: boolean) =>
      api('/api/supply-points', { method: 'POST', body: JSON.stringify({ ...spForm, clientId, confermaVoltura }) });
    // Errore sul codice POD/PDR: sotto il campo (D12, 5Q.2); gli altri restano come notifica
    const showError = (ex: unknown) => {
      if (ex instanceof ApiError && ex.data.field === 'code') setSpCodeErr(ex.message);
      else toast.error(tr('Utenza non aggiunta: {{message}}', { message: (ex as Error).message }));
    };
    setSpCodeErr('');
    try {
      await send(false);
    } catch (ex) {
      if (!(ex instanceof ApiError && ex.data.code === 'UTENZA_ALTRA_SCHEDA')) { showError(ex); return; }
      if (!(await confirm({ title: tr('Utenza già in un\'altra scheda'), message: tr('{{message}} Se sì, viene aggiunta anche qui e annotata in cronologia.', { message: ex.message }), confirmLabel: tr('Sì, voltura o subentro') }))) { setSpCodeErr(ex.message); return; }
      try { await send(true); } catch (ex2) { showError(ex2); return; }
    }
    toast.success(tr('Utenza aggiunta.'));
    closeSpForm();
    await onChanged();
  };

  const handleDeleteSp = async (spId: number) => {
    if (!(await confirm({ title: tr('Eliminare questa utenza POD/PDR?'), message: tr('Le pratiche collegate restano, senza utenza.'), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/supply-points/${spId}`, { method: 'DELETE' });
      toast.success(tr('Utenza eliminata.'));
      await onChanged();
    } catch (ex) {
      toast.error(tr('Utenza non eliminata: {{message}}', { message: (ex as Error).message }));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => setShowSpForm(true)} variant="primary">
          <Plus className="w-4 h-4" /> {tr('Aggiungi utenza')}
        </Button>
      </div>

      <SidePanel
        open={showSpForm}
        title={tr('Nuova utenza')}
        onClose={askClose}
        footer={
          <>
            <Button onClick={askClose}>{tr('Annulla')}</Button>
            <Button type="submit" form="new-supply" variant="primary">{tr('Salva utenza')}</Button>
          </>
        }
      >
        <form id="new-supply" onSubmit={handleAddSp} className="space-y-3 text-xs">
          <Field label={tr('Utenza')}>
            <Select value={spForm.commodity} onChange={(e) => setSpForm({ ...spForm, commodity: e.target.value })}>
              <option value="LUCE">{tr('LUCE (POD)')}</option><option value="GAS">{tr('GAS (PDR)')}</option>
            </Select>
          </Field>
          <Field label={<>{tr('Codice POD / PDR')}
              <ValidationBadge
                value={spForm.code}
                isValid={spForm.commodity === 'LUCE' ? validatePOD(spForm.code) : validatePDR(spForm.code)}
              /></>} error={spCodeErr}>
            <Input
              value={spForm.code}
              onChange={(e) => { setSpForm({ ...spForm, code: e.target.value.toUpperCase() }); setSpCodeErr(''); }}

              className={`font-mono ${spCodeErr ? fieldErrorClass : fieldToneClass(spForm.code, spForm.commodity === 'LUCE' ? validatePOD(spForm.code) : validatePDR(spForm.code))}`}
            />
          </Field>
          <Field label={tr('Fornitore attuale')}><Input value={spForm.fornitoreAttuale} onChange={(e) => setSpForm({ ...spForm, fornitoreAttuale: e.target.value })} /></Field>
          <Field label={tr('Consumo annuo (kWh/Smc)')}><Input type="number" value={spForm.consumoAnnuo || ''} onChange={(e) => setSpForm({ ...spForm, consumoAnnuo: e.target.value })} /></Field>
          <Field label={tr('Comune fornitura')}>
            <ComuneAutocomplete
              value={spForm.comune || ''}
              onChange={(v) => setSpForm({ ...spForm, comune: v })}
              onSelect={(c) => setSpForm({ ...spForm, comune: c.nome, provincia: c.prov })}
            />
          </Field>
          <Field label={<>{tr('CAP / Prov')}<ValidationBadge value={spForm.cap} isValid={validateCAP(spForm.cap)} /></>}><div className="flex gap-1"><Input aria-label="CAP" maxLength={5} value={spForm.cap || ''} onChange={(e) => setSpForm({ ...spForm, cap: e.target.value })} placeholder="CAP" className={fieldToneClass(spForm.cap, validateCAP(spForm.cap))} /><Input aria-label={tr('Provincia')} maxLength={2} value={spForm.provincia || ''} onChange={(e) => setSpForm({ ...spForm, provincia: e.target.value.toUpperCase() })} placeholder="PR" className={`w-14 text-center ${fieldToneClass(spForm.provincia, validateProv(spForm.provincia))}`} /></div></Field>
          <Field label={tr('Tipologia / Uso')}>
            <Select value={spForm.tipologiaCliente} onChange={(e) => setSpForm({ ...spForm, tipologiaCliente: e.target.value })}>
              <option value="dom_res">{tr('Domestico Residente')}</option><option value="non_res">{tr('Domestico Non Residente')}</option><option value="pertinenza">{tr('Pertinenza / Altri Usi CF')}</option><option value="bta">{tr('Business BTA / Altri Usi')}</option><option value="condominio">{tr('Condominio')}</option><option value="comm">{tr('Gas Commerciale')}</option><option value="ind">{tr('Gas Industriale')}</option>
            </Select>
          </Field>
        </form>
      </SidePanel>

      {supplyPoints.length === 0 && (
        <div className={cardClass}><EmptyState title={tr('Ancora nessuna utenza')} description={tr('Aggiungi il POD o il PDR: serve per la PDA e per la pratica.')} /></div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {supplyPoints.map((sp) => (
          <div key={sp.id} className={`${cardClass} px-4 pb-4 space-y-2 text-xs`}>
            <div className="flex items-center justify-between -mx-4 mb-3 px-4 py-2 bg-head border-b border-line rounded-t-[11px]">
              <div className="flex items-center gap-2">
                <CommodityBadge commodity={sp.commodity} />
                <span className="font-mono font-bold text-sm text-slate-900">{sp.code || tr('Codice da inserire')}</span>
              </div>
              <IconButton onClick={() => handleDeleteSp(sp.id)} title={tr('Elimina')} label={tr('Elimina l\'utenza {{code}}', { code: sp.code || tr(sp.commodity) })} danger><Trash2 className="w-4 h-4" /></IconButton>
            </div>
            <div className="text-slate-600 grid grid-cols-2 gap-1">
              <div>{tr('Fornitore attuale:')} <span className="font-semibold text-slate-800">{sp.fornitoreAttuale || '—'}</span></div>
              <div>{tr('Mercato:')} <span className="font-semibold text-slate-800">{sp.mercatoAttuale ? tr(sp.mercatoAttuale) : '—'}</span></div>
              <div>{tr('Consumo:')} <span className="font-semibold">{sp.consumoAnnuo || '—'}</span></div>
              <div>{tr('Località:')} <span className="font-semibold">{sp.comune ? `${sp.comune} (${sp.provincia || ''})` : '—'}</span></div>
            </div>
            {sp.notes && <div className="text-muted italic">{sp.notes}</div>}
            <SupplyPdaFields sp={sp} onSaved={onChanged} />
            <AttachmentBox clientId={clientId} title={tr('Bollette')} items={media.filter((m) => m.supplyPointId === sp.id)} uploadCategory={sp.commodity === 'GAS' ? 'BOLLETTA_GAS' : 'BOLLETTA_LUCE'} supplyPointId={sp.id} onChanged={onChanged} />
          </div>
        ))}
      </div>
    </div>
  );
}
