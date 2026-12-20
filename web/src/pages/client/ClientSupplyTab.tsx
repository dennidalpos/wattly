import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { validateCAP, validatePDR, validatePOD, validateProv } from '@shared/validators';
import { api, ApiError } from '../../api/client';
import { AttachmentBox } from '../../components/Attachments';
import { CommodityBadge } from '../../components/CommodityBadge';
import { ComuneAutocomplete } from '../../components/ComuneAutocomplete';
import { useConfirm } from '../../components/ConfirmDialog';
import { fieldToneClass, ValidationBadge } from '../../components/ValidationBadge';
import { useFormSnapshot, useToast } from '../../components/ui';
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
      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
        <span className="text-slate-500">{summary || tr('Dati per le PDA non indicati')}</span>
        <button type="button" onClick={() => { setV(saved()); setOpen(true); }} className="text-sky-700 font-bold hover:underline cursor-pointer">{tr('Dati per le PDA')}</button>
      </div>
    );
  }
  return (
    <form onSubmit={save} className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2">
      {isLuce ? (
        <label className="font-bold text-slate-600">{tr('Opzione tariffaria')}
          <select value={v.opzioneTariffaria} onChange={(e) => setV({ ...v, opzioneTariffaria: e.target.value })} className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-1.5 font-normal">
            <option value="">—</option><option value="MONORARIA">{tr('Monoraria')}</option><option value="BIORARIA">{tr('Bioraria')}</option><option value="MULTIORARIA">{tr('Multioraria (fasce)')}</option>
          </select>
        </label>
      ) : (
        <label className="font-bold text-slate-600">{tr('Classe contatore')}
          <input value={v.gasClasseCalibro} onChange={(e) => setV({ ...v, gasClasseCalibro: e.target.value })} placeholder={tr('Es. G4')} className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-1.5 font-normal" />
        </label>
      )}
      <label className="font-bold text-slate-600">{tr('Codice / categoria d\'uso')}
        <input value={v.codiceUso} onChange={(e) => setV({ ...v, codiceUso: e.target.value })} placeholder={isLuce ? tr('Dalla bolletta') : tr('Es. C1')} className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-1.5 font-normal" />
      </label>
      {err && <div className="col-span-2 text-rose-700">{err}</div>}
      <div className="col-span-2 flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="px-2.5 py-1 rounded border border-slate-300">{tr('Annulla')}</button>
        <button disabled={busy} className="px-3 py-1 rounded bg-sky-800 text-white font-bold cursor-pointer">{busy ? tr('Salvataggio…') : tr('Salva')}</button>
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
  useFormSnapshot(`client-${clientId}-new-sp`, spForm, { enabled: showSpForm, scope: `/clienti/${clientId}`, label: tr('Utenze') });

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
        <button onClick={() => setShowSpForm(!showSpForm)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-800 text-white text-xs font-bold cursor-pointer">
          <Plus className="w-4 h-4" /> {tr('Aggiungi utenza')}
        </button>
      </div>

      {showSpForm && (
        <form onSubmit={handleAddSp} className="bg-white rounded-xl border border-sky-200 p-4 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-bold text-slate-600 mb-1">{tr('Utenza')}</label>
            <select value={spForm.commodity} onChange={(e) => setSpForm({ ...spForm, commodity: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2">
              <option value="LUCE">{tr('LUCE (POD)')}</option><option value="GAS">{tr('GAS (PDR)')}</option>
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-600 mb-1">
              {tr('Codice POD / PDR')}
              <ValidationBadge
                value={spForm.code}
                isValid={spForm.commodity === 'LUCE' ? validatePOD(spForm.code) : validatePDR(spForm.code)}
              />
            </label>
            <input
              value={spForm.code}
              onChange={(e) => { setSpForm({ ...spForm, code: e.target.value.toUpperCase() }); setSpCodeErr(''); }}
              aria-invalid={spCodeErr ? true : undefined}
              aria-describedby={spCodeErr ? 'sp-code-err' : undefined}
              className={`w-full border rounded-lg px-2.5 py-2 font-mono ${spCodeErr ? 'border-rose-400 bg-rose-50' : fieldToneClass(spForm.code, spForm.commodity === 'LUCE' ? validatePOD(spForm.code) : validatePDR(spForm.code))}`}
            />
            {spCodeErr && <p id="sp-code-err" role="alert" className="mt-1 text-xs font-semibold text-rose-700">{spCodeErr}</p>}
          </div>
          <div><label className="block font-bold text-slate-600 mb-1">{tr('Fornitore attuale')}</label><input value={spForm.fornitoreAttuale} onChange={(e) => setSpForm({ ...spForm, fornitoreAttuale: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2" /></div>
          <div><label className="block font-bold text-slate-600 mb-1">{tr('Consumo annuo (kWh/Smc)')}</label><input type="number" value={spForm.consumoAnnuo || ''} onChange={(e) => setSpForm({ ...spForm, consumoAnnuo: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2" /></div>
          <div>
            <label className="block font-bold text-slate-600 mb-1">{tr('Comune fornitura')}</label>
            <ComuneAutocomplete
              value={spForm.comune || ''}
              onChange={(v) => setSpForm({ ...spForm, comune: v })}
              onSelect={(c) => setSpForm({ ...spForm, comune: c.nome, provincia: c.prov })}
              className="py-2"
            />
          </div>
          <div><label className="block font-bold text-slate-600 mb-1">{tr('CAP / Prov')}<ValidationBadge value={spForm.cap} isValid={validateCAP(spForm.cap)} /></label><div className="flex gap-1"><input maxLength={5} value={spForm.cap || ''} onChange={(e) => setSpForm({ ...spForm, cap: e.target.value })} placeholder="CAP" className={`w-full border rounded-lg px-2 py-2 ${fieldToneClass(spForm.cap, validateCAP(spForm.cap))}`} /><input maxLength={2} value={spForm.provincia || ''} onChange={(e) => setSpForm({ ...spForm, provincia: e.target.value.toUpperCase() })} placeholder="PR" className={`w-14 border rounded-lg px-2 py-2 text-center ${fieldToneClass(spForm.provincia, validateProv(spForm.provincia))}`} /></div></div>
          <div>
            <label className="block font-bold text-slate-600 mb-1">{tr('Tipologia / Uso')}</label>
            <select value={spForm.tipologiaCliente} onChange={(e) => setSpForm({ ...spForm, tipologiaCliente: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2">
              <option value="dom_res">{tr('Domestico Residente')}</option><option value="non_res">{tr('Domestico Non Residente')}</option><option value="pertinenza">{tr('Pertinenza / Altri Usi CF')}</option><option value="bta">{tr('Business BTA / Altri Usi')}</option><option value="condominio">{tr('Condominio')}</option><option value="comm">{tr('Gas Commerciale')}</option><option value="ind">{tr('Gas Industriale')}</option>
            </select>
          </div>
          <div className="flex items-end justify-end gap-2">
            <button type="button" onClick={closeSpForm} className="px-3 py-2 rounded-lg border border-slate-300">{tr('Annulla')}</button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-sky-800 text-white font-bold cursor-pointer">{tr('Salva utenza')}</button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {supplyPoints.map((sp) => (
          <div key={sp.id} className="bg-white rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CommodityBadge commodity={sp.commodity} />
                <span className="font-mono font-bold text-sm text-slate-900">{sp.code || tr('Codice da inserire')}</span>
              </div>
              <button type="button" onClick={() => handleDeleteSp(sp.id)} title={tr('Elimina')} aria-label={tr('Elimina l\'utenza {{code}}', { code: sp.code || tr(sp.commodity) })} className="p-1 text-slate-500 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
            </div>
            <div className="text-slate-600 grid grid-cols-2 gap-1">
              <div>{tr('Fornitore attuale:')} <span className="font-semibold text-slate-800">{sp.fornitoreAttuale || '—'}</span></div>
              <div>{tr('Mercato:')} <span className="font-semibold text-slate-800">{sp.mercatoAttuale ? tr(sp.mercatoAttuale) : '—'}</span></div>
              <div>{tr('Consumo:')} <span className="font-semibold">{sp.consumoAnnuo || '—'}</span></div>
              <div>{tr('Località:')} <span className="font-semibold">{sp.comune ? `${sp.comune} (${sp.provincia || ''})` : '—'}</span></div>
            </div>
            {sp.notes && <div className="text-slate-500 italic">{sp.notes}</div>}
            <SupplyPdaFields sp={sp} onSaved={onChanged} />
            <AttachmentBox clientId={clientId} title={tr('Bollette')} items={media.filter((m) => m.supplyPointId === sp.id)} uploadCategory={sp.commodity === 'GAS' ? 'BOLLETTA_GAS' : 'BOLLETTA_LUCE'} supplyPointId={sp.id} onChanged={onChanged} />
          </div>
        ))}
      </div>
    </div>
  );
}
