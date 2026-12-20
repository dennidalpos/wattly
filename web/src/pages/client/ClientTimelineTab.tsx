import React, { useMemo, useState } from 'react';
import { History } from 'lucide-react';
import { api } from '../../api/client';
import { fmtDate } from '../../lib/format';
import { Button, Field, Input, SearchInput, Select, Textarea, useFormSnapshot, useToast } from '../../components/ui';
import { tr } from '../../i18n';

type Row = Record<string, any>;

/** Scheda cliente → Cronologia: eventi filtrabili e nota manuale. */
export function ClientTimelineTab({ clientId, timeline, supplyPoints, onChanged }: { clientId: number; timeline: Row[]; supplyPoints: Row[]; onChanged: () => Promise<void> | void }) {
  const [tlFilterSp, setTlFilterSp] = useState('');
  const [tlSearch, setTlSearch] = useState('');
  const [tlType, setTlType] = useState('');
  const [tlOrder, setTlOrder] = useState<'desc' | 'asc'>('desc');
  const emptyNote = () => ({ title: '', description: '', eventDate: new Date().toISOString().slice(0, 10), supplierName: '', offerCte: '' });
  const [tlNote, setTlNote] = useState(emptyNote);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  // 5S.4: nota scritta e non registrata (ambito: tutta la scheda, le linguette non chiedono)
  const noteSnap = useFormSnapshot(`client-${clientId}-nota`, tlNote, { scope: `/clienti/${clientId}`, label: tr('Cronologia') });

  const filteredTimeline = useMemo(() => {
    const base = timeline.filter((e) => {
      if (tlFilterSp && String(e.supplyPointId || '') !== tlFilterSp) return false;
      if (tlType && e.eventType !== tlType) return false;
      if (tlSearch.trim()) {
        const needle = tlSearch.trim().toLowerCase();
        const hay = `${e.title || ''} ${e.description || ''} ${e.supplierName || ''} ${e.offerCte || ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    return [...base].sort((a, b) => {
      const cmp = String(a.eventDate || '').localeCompare(String(b.eventDate || ''));
      return tlOrder === 'asc' ? cmp : -cmp;
    });
  }, [timeline, tlFilterSp, tlType, tlSearch, tlOrder]);

  const handleAddTimeline = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api(`/api/clients/${clientId}/timeline`, { method: 'POST', body: JSON.stringify(tlNote) });
      const clean = emptyNote();
      setTlNote(clean);
      noteSnap.markSaved(clean);
      toast.success(tr('Nota registrata in cronologia.'));
      await onChanged();
    } catch (ex) {
      toast.error(tr('Nota non registrata: {{message}}', { message: (ex as Error).message }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 bg-white rounded-xl border border-line p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-800">
            <History className="w-4 h-4 text-sky-700" aria-hidden="true" />
            {tr('Cronologia ({{n}})', { n: filteredTimeline.length })}
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <SearchInput value={tlSearch} onChange={(e) => setTlSearch(e.target.value)} placeholder={tr('Filtra evento/CTE...')} label={tr('Filtra eventi')} />
            <Select value={tlType} onChange={(e) => setTlType(e.target.value)} aria-label={tr('Tipo di evento')} className="w-auto">
              <option value="">{tr('Tutti gli eventi')}</option>
              <option value="SWITCH_FIRMATO">{tr('Switch Firmato')}</option>
              <option value="ATTIVAZIONE">{tr('Attivazione')}</option>
              <option value="PAGAMENTO">{tr('Pagamento')}</option>
              <option value="KO">{tr('KO')}</option>
              <option value="NOTA">{tr('Nota')}</option>
            </Select>
            <Select value={tlFilterSp} onChange={(e) => setTlFilterSp(e.target.value)} aria-label={tr('Utenza')} className="w-auto">
              <option value="">{tr('Tutte le utenze')}</option>
              {supplyPoints.map((sp) => (
                <option key={sp.id} value={String(sp.id)}>{tr(sp.commodity)} {sp.code || sp.notes || `#${sp.id}`}</option>
              ))}
            </Select>
            <Select value={tlOrder} onChange={(e) => setTlOrder(e.target.value as 'desc' | 'asc')} aria-label={tr('Ordine')} className="w-auto">
              <option value="desc">{tr('Più recenti')}</option>
              <option value="asc">{tr('Più vecchi')}</option>
            </Select>
          </div>
        </div>

        <div className="relative pl-6 border-l-2 border-line space-y-5">
          {filteredTimeline.map((ev) => (
            <div key={ev.id} className="relative">
              <span className={`absolute -left-[31px] top-1 w-3.5 h-3.5 rounded-full border-2 border-white ${
                ev.eventType === 'KO' ? 'bg-rose-500' :
                ev.eventType === 'PAGAMENTO' || ev.eventType === 'ATTIVAZIONE' ? 'bg-emerald-500' :
                ev.eventType === 'SWITCH_FIRMATO' ? 'bg-sky-600' : 'bg-slate-400'
              }`} />
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">{fmtDate(ev.eventDate)}</span>
                <span className="font-bold text-slate-900">{ev.title}</span>
                {ev.offerCte && <span className="px-2 py-0.5 rounded bg-sky-50 text-brand font-semibold">{tr('CTE:')} {ev.offerCte}</span>}
              </div>
              {ev.description && <p className="text-xs text-slate-600 mt-1">{ev.description}</p>}
              {ev.documentRef && <div className="text-xs text-muted mt-0.5">{tr('Rif. documento:')} {ev.documentRef}</div>}
            </div>
          ))}
        </div>
      </div>

      <form onSubmit={handleAddTimeline} className="bg-white rounded-xl border border-line p-4 space-y-3 h-fit text-xs">
        <h3 className="font-bold text-sm text-slate-800">{tr('Aggiungi Evento / Nota Storica')}</h3>
        <Field label={tr('Data Evento')}><Input type="date" required value={tlNote.eventDate} onChange={(e) => setTlNote({ ...tlNote, eventDate: e.target.value })}  /></Field>
        <Field label={tr('Titolo *')}><Input required value={tlNote.title} onChange={(e) => setTlNote({ ...tlNote, title: e.target.value })} placeholder={tr('Es. Invio disdetta / Sollecito QC')}  /></Field>
        <Field label={tr('Fornitore / CTE')}><Input value={tlNote.supplierName} onChange={(e) => setTlNote({ ...tlNote, supplierName: e.target.value })}  /></Field>
        <Field label={tr('Descrizione')}><Textarea rows={3} value={tlNote.description} onChange={(e) => setTlNote({ ...tlNote, description: e.target.value })}  /></Field>
        <Button type="submit" disabled={saving} variant="primary" className="w-full">{tr('Registra nella Timeline')}</Button>
      </form>
    </div>
  );
}
