import { useState } from 'react';
import { CheckCircle2, FileSignature, Upload, X } from 'lucide-react';
import { formatStandardMediaName, SIGNED_CATEGORY_FOR } from '@shared/media-naming';
import { api } from '../../api/client';
import { Button, Dialog, Field, IconButton, Input, Select, useToast } from '../ui';
import { MEDIA_CATEGORIES } from './Attachments';
import { tr } from '../../i18n';

type Row = Record<string, any>;

/**
 * Modale per importare la copia firmata in sostituzione di un documento in attesa di firma.
 * Il vecchio file non firmato esce dall'elenco attivo e viene conservato sul disco nella cartella rimossi.
 */
export function ReplaceSignedModal({
  item,
  onDone,
  onClose
}: {
  item: Row;
  onDone: () => Promise<void> | void;
  onClose: () => void;
}) {
  const toast = useToast();
  const defaultCat: string = SIGNED_CATEGORY_FOR[String(item.category || '')] || String(item.category || 'PDA_FIRMATA');
  const [category, setCategory] = useState<string>(defaultCat);
  const [customLabel, setCustomLabel] = useState('');
  const [issueDate, setIssueDate] = useState(String(item.issueDate || ''));
  const [expiryDate, setExpiryDate] = useState(String(item.expiryDate || ''));
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const previewName = file ? formatStandardMediaName(category, customLabel, file.name) : '';

  const submitUpload = async () => {
    if (!file) { toast.error(tr('Seleziona il file firmato da importare.')); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('category', category);
      fd.append('customLabel', customLabel);
      if (issueDate) fd.append('issueDate', issueDate);
      if (expiryDate) fd.append('expiryDate', expiryDate);
      fd.append('file', file);
      const res = await api<{ replacedName?: string }>(`/api/media/${item.id}/replace-signed`, { method: 'POST', body: fd });
      toast.success(tr('Documento firmato importato (sostituito {{name}}).', { name: res.replacedName || item.originalName }));
      await onDone();
      onClose();
    } catch (e) {
      toast.error(tr('Sostituzione non riuscita: {{message}}', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const markSameFileSigned = async () => {
    setBusy(true);
    try {
      await api(`/api/media/${item.id}/mark-signed`, { method: 'POST', body: JSON.stringify({ keepCopy: false, category }) });
      toast.success(tr('Documento segnato come firmato.'));
      await onDone();
      onClose();
    } catch (e) {
      toast.error(tr('Operazione non riuscita: {{message}}', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      aria-label={tr('Importa documento firmato')}
      className="m-auto w-[min(560px,calc(100vw-2rem))] p-0 rounded-lg border border-line bg-white shadow-2xl overflow-hidden backdrop:bg-black/60"
    >
      <div className="px-4 py-3 border-b border-line bg-head flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
          <FileSignature className="w-4 h-4 text-emerald-700" aria-hidden="true" />
          {tr('Importa documento firmato')}
        </div>
        <IconButton label={tr('Chiudi')} onClick={onClose}><X className="w-4 h-4" /></IconButton>
      </div>

      <div className="p-4 space-y-3 text-xs">
        <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
          <div className="font-semibold">{tr('Sostituisce il documento in attesa di firma:')}</div>
          <div className="font-mono break-all mt-0.5">{item.originalName}</div>
          <div className="text-[11px] mt-1">{tr('La copia non firmata viene rimossa dall\'elenco attivo e conservata al sicuro sul disco.')}</div>
        </div>

        <Field label={tr('Classificazione finale')}>
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {MEDIA_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>

        <Field label={tr('Testo aggiuntivo nel nome file (facoltativo)')}>
          <Input value={customLabel} onChange={(e) => setCustomLabel(e.target.value)} maxLength={80} placeholder={tr('Es. Firmato OTP o scansione')} />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={tr('Data rilascio (facoltativa)')}>
            <Input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
          </Field>
          <Field label={tr('Data scadenza (facoltativa)')}>
            <Input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
          </Field>
        </div>

        <label className="flex flex-col items-center justify-center rounded-md border-2 border-dashed border-emerald-400 bg-emerald-50/40 hover:bg-emerald-50 px-4 py-5 text-center cursor-pointer focus-ring">
          <Upload className="w-5 h-5 text-emerald-700 mb-1" aria-hidden="true" />
          <span className="font-medium text-slate-800">{file ? file.name : tr('Scegli il file firmato (PDF, JPG, PNG, HEIC…)')}</span>
          <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.bmp,.doc,.docx,.xlsx" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        </label>

        {previewName && (
          <div className="rounded border border-line bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700">
            {tr('Nome file archiviato:')} <code className="font-mono font-semibold text-slate-900 break-all">{previewName}</code>
          </div>
        )}

        <div className="pt-1 text-[11px] text-muted flex items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void markSameFileSigned()}
            className="inline-flex items-center gap-1 text-emerald-800 hover:underline cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            {tr('Il file già presente è firmato (cambia solo stato senza ricaricare)')}
          </button>
        </div>
      </div>

      <div className="px-4 py-3 border-t border-line bg-slate-50 flex justify-end gap-2">
        <Button onClick={onClose} disabled={busy}>{tr('Annulla')}</Button>
        <Button variant="primary" loading={busy} disabled={!file} onClick={() => void submitUpload()}>
          {tr('Sostituisci con il firmato')}
        </Button>
      </div>
    </Dialog>
  );
}
