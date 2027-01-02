import React, { useMemo, useRef, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { api, fieldErrorOf, type FieldError } from '../../api/client';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { finishCallback, OutcomeBadge, type ClientCallback } from '../../components/records/ContactOutcome';
import { fmtDate, fmtDayOf } from '../../lib/format';
import { Button, Field, IconButton, Input, SearchInput, Select, Textarea, useFormSnapshot, useToast, CardHeader, cardClass, ScrollBox, EmptyState, Notice } from '../../components/ui';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';
import { localDay } from '@shared/local-day';

type Row = Record<string, any>;

/** Tutti i tipi di evento che il programma scrive (rotte del server e collegamenti ai portali). */
const EVENT_TYPES: Array<[string, string]> = [
  ['SWITCH_FIRMATO', tr('Switch firmato')], ['VOLTURA', tr('Voltura')], ['SUBENTRO', tr('Subentro')], ['ATTIVAZIONE', tr('Attivazione')],
  ['PAGAMENTO', tr('Pagamento')], ['KO', tr('KO')], ['AGGIORNAMENTO_PORTALE', tr('Aggiornamento dal portale')],
  ['PDF_GENERATO', tr('PDF generato')], ['PDF_IMPORTATO', tr('PDF importato')], ['CONTATTO', tr('Contatto')], ['NOTA', tr('Nota')]
];

/** Scheda cliente → Cronologia: eventi filtrabili e nota manuale. */
export function ClientTimelineTab({ clientId, timeline, callbacks, supplyPoints, onChanged }: { clientId: number; timeline: Row[]; callbacks: ClientCallback[]; supplyPoints: Row[]; onChanged: () => Promise<void> | void }) {
  const [tlFilterSp, setTlFilterSp] = useState('');
  const [tlSearch, setTlSearch] = useState('');
  const [tlType, setTlType] = useState('');
  const [tlOrder, setTlOrder] = useState<'desc' | 'asc'>('desc');
  const emptyNote = () => ({ title: '', description: '', eventDate: localDay(), supplierName: '', offerCte: '' });
  const [tlNote, setTlNote] = useState(emptyNote);
  const [saving, setSaving] = useState(false);
  /** Evento che si sta correggendo nel modulo; null = nota nuova */
  const [editingId, setEditingId] = useState<number | null>(null);
  const [err, setErr] = useState<FieldError | null>(null);
  const confirm = useConfirm();
  const { hasPortals } = usePortal();
  /** Gli eventi scritti leggendo un portale lo nominano nel titolo: senza un portale in funzione se ne legge solo il fatto. */
  const titleOf = (ev: Row): string => (hasPortals || !ev.title ? ev.title : ev.title.replace(/^Portale: /, tr('Stato: ')).replace(/^Pratica dal portale: /, tr('Pratica: ')));
  const toast = useToast();
  const formRef = useRef<HTMLFormElement>(null);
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

  const fill = (id: number | null, note: ReturnType<typeof emptyNote>) => { setEditingId(id); setTlNote(note); noteSnap.markSaved(note); setErr(null); };
  const resetForm = () => fill(null, emptyNote());
  const canDrop = async () => !noteSnap.dirty || confirm({ title: tr('Modifiche non salvate'), message: tr('La nota che stai scrivendo va persa.'), confirmLabel: tr('Continua'), danger: true });
  const startEdit = async (ev: Row) => {
    if (!(await canDrop())) return;
    fill(ev.id, { title: ev.title || '', description: ev.description || '', eventDate: ev.eventDate || '', supplierName: ev.supplierName || '', offerCte: ev.offerCte || '' });
    formRef.current?.scrollIntoView({ block: 'nearest' });
    formRef.current?.querySelector<HTMLInputElement>('input:not([type=date])')?.focus();
  };
  const remove = async (ev: Row) => {
    if (!(await confirm({ title: tr('Eliminare questa nota?'), message: `${fmtDate(ev.eventDate)} · ${titleOf(ev)}`, confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/clients/${clientId}/timeline/${ev.id}`, { method: 'DELETE' });
      if (editingId === ev.id) resetForm();
      toast.success(tr('Nota eliminata.'));
      await onChanged();
    } catch (ex) { toast.error((ex as Error).message); }
  };

  const planned = callbacks.find((c) => !c.doneAt);
  const finish = async (id: number) => {
    try {
      await finishCallback(clientId, id);
      toast.success(tr('Richiamo segnato come fatto.'));
      await onChanged();
    } catch (ex) { toast.error((ex as Error).message); }
  };

  const handleAddTimeline = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true); setErr(null);
    try {
      await api(`/api/clients/${clientId}/timeline${editingId ? `/${editingId}` : ''}`, { method: editingId ? 'PUT' : 'POST', body: JSON.stringify(tlNote) });
      toast.success(editingId ? tr('Nota aggiornata.') : tr('Nota registrata in cronologia.'));
      resetForm();
      await onChanged();
    } catch (ex) {
      setErr(fieldErrorOf(ex));
      toast.error(tr('Nota non registrata: {{message}}', { message: (ex as Error).message }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className={`${cardClass} lg:col-span-2`}>
        <CardHeader
          title={tr('Cronologia')}
          count={filteredTimeline.length}
          actions={
            <>
              <SearchInput value={tlSearch} onChange={(e) => setTlSearch(e.target.value)} placeholder={tr('Filtra evento/CTE...')} label={tr('Filtra eventi')} />
              <Select value={tlType} onChange={(e) => setTlType(e.target.value)} aria-label={tr('Tipo di evento')} className="w-auto">
                <option value="">{tr('Tutti gli eventi')}</option>
                {EVENT_TYPES.map(([value, label]) => <option key={value} value={value}>{value === 'AGGIORNAMENTO_PORTALE' && !hasPortals ? tr('Aggiornamento dello stato') : label}</option>)}
              </Select>
              <Select value={tlFilterSp} onChange={(e) => setTlFilterSp(e.target.value)} aria-label={tr('Fornitura')} className="w-auto">
                <option value="">{tr('Tutte le forniture')}</option>
                {supplyPoints.map((sp) => (
                  <option key={sp.id} value={String(sp.id)}>{tr(sp.commodity)} {sp.code || sp.notes || `#${sp.id}`}</option>
                ))}
              </Select>
              <Select value={tlOrder} onChange={(e) => setTlOrder(e.target.value as 'desc' | 'asc')} aria-label={tr('Ordine')} className="w-auto">
                <option value="desc">{tr('Più recenti')}</option>
                <option value="asc">{tr('Più vecchi')}</option>
              </Select>
            </>
          }
        />
        {planned && (
          <Notice tone={planned.dueDate <= localDay() ? 'warning' : 'info'} className="m-4 mb-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{tr('Da richiamare il {{date}}', { date: fmtDate(planned.dueDate) })}</span>
              <Button variant="link" onClick={() => void finish(planned.id)}>{tr('Segna come fatto')}</Button>
            </div>
          </Notice>
        )}
        {filteredTimeline.length === 0 ? <EmptyState title={timeline.length === 0 ? tr('Ancora nessun evento in cronologia') : tr('Nessun evento con questi filtri')} /> : <ScrollBox height="lg" className="p-5">
          <div className="relative pl-6 border-l-2 border-line space-y-5">
            {filteredTimeline.map((ev) => {
              const callback = callbacks.find((c) => c.eventId === ev.id);
              return <div key={ev.id} className="relative">
                <span className={`absolute -left-[31px] top-1 w-3.5 h-3.5 rounded-full border-2 border-white ${
                  ev.eventType === 'KO' ? 'bg-rose-500' :
                  ev.eventType === 'PAGAMENTO' || ev.eventType === 'ATTIVAZIONE' ? 'bg-emerald-500' :
                  ev.eventType === 'SWITCH_FIRMATO' ? 'bg-sky-600' : 'bg-slate-400'
                }`} />
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">{fmtDate(ev.eventDate)}</span>
                  <span className="font-semibold text-slate-900">{titleOf(ev)}</span>
                  <OutcomeBadge code={ev.outcome} />
                  {ev.offerCte && <span className="px-2 py-0.5 rounded bg-sky-50 text-brand font-medium">{tr('CTE:')} {ev.offerCte}</span>}
                  <span className="ml-auto">
                    <IconButton onClick={() => void startEdit(ev)} title={tr('Modifica')} label={tr('Modifica {{label}}', { label: titleOf(ev) })}><Pencil className="w-3.5 h-3.5" /></IconButton>
                    <IconButton danger onClick={() => void remove(ev)} title={tr('Elimina')} label={tr('Elimina {{label}}', { label: titleOf(ev) })}><Trash2 className="w-3.5 h-3.5" /></IconButton>
                  </span>
                </div>
                {ev.description && <p className="text-xs text-slate-600 mt-1">{ev.description}</p>}
                {ev.documentRef && <div className="text-xs text-muted mt-0.5">{tr('Rif. documento:')} {ev.documentRef}</div>}
                {callback && <div className="text-xs text-muted mt-0.5">{callback.doneAt ? tr('Richiamo del {{date}}, chiuso il {{done}}', { date: fmtDate(callback.dueDate), done: fmtDayOf(callback.doneAt) }) : tr('Richiamo il {{date}}', { date: fmtDate(callback.dueDate) })}</div>}
              </div>;
            })}
          </div>
        </ScrollBox>}
      </div>

      <form ref={formRef} onSubmit={handleAddTimeline} className={`${cardClass} h-fit`}>
        <CardHeader title={editingId ? tr('Modifica la nota') : tr('Aggiungi un evento o una nota')} />
        <div className="p-4 space-y-3 text-xs">
          <Field label={tr('Data evento')} error={err?.field === 'eventDate' && err.text}><Input type="date" required value={tlNote.eventDate} onChange={(e) => setTlNote({ ...tlNote, eventDate: e.target.value })}  /></Field>
          <Field label={tr('Titolo *')} error={err?.field === 'title' && err.text}><Input required value={tlNote.title} onChange={(e) => setTlNote({ ...tlNote, title: e.target.value })} placeholder={tr('Es. Invio disdetta / Sollecito QC')}  /></Field>
          <Field label={tr('Fornitore / CTE')}><Input value={tlNote.supplierName} onChange={(e) => setTlNote({ ...tlNote, supplierName: e.target.value })}  /></Field>
          <Field label={tr('Descrizione')}><Textarea rows={3} value={tlNote.description} onChange={(e) => setTlNote({ ...tlNote, description: e.target.value })}  /></Field>
          <Button type="submit" disabled={saving} variant="primary" className="w-full">{editingId ? tr('Salva') : tr('Aggiungi alla cronologia')}</Button>
          {editingId && <Button onClick={() => void canDrop().then((ok) => { if (ok) resetForm(); })} disabled={saving} className="w-full">{tr('Annulla')}</Button>}
        </div>
      </form>
    </div>
  );
}
