import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText, Paperclip, Trash2, Upload } from 'lucide-react';
import { api } from '../../api/client';
import { tr } from '../../i18n';
import { useConfirm } from '../ui/ConfirmDialog';
import { FilePreview, isPdfName } from './FilePreview';
import { Button, IconButton, InfoTip, Input, Select, SidePanel, useToast } from '../ui';
import { useDownload } from './useDownload';

type RecordOwner = 'mandate' | 'agency' | 'supplier';
interface RecordFile { id: number; category: string; originalName: string; expiryDate: string | null }

const CATEGORIES: Record<string, string> = {
  LETTERA_INCARICO: tr('Lettera d\'incarico'), LISTINO: tr('Listino'), CONDIZIONI: tr('Condizioni'), VADEMECUM: tr('Vademecum'), ALTRO: tr('Altro')
};

/** Documento con tipo e scadenza: si salvano appena scelti. */
function FileRow({ file, onSelectFile, canEdit, onChanged }: {
  file: RecordFile;
  onSelectFile: (f: RecordFile) => void;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const download = useDownload();
  const [expiry, setExpiry] = useState(file.expiryDate || '');
  useEffect(() => setExpiry(file.expiryDate || ''), [file.expiryDate]);
  const url = `/api/record-files/${file.id}`;
  const fetchFile = () => download(`${url}/download`, file.originalName);

  const save = async (body: Record<string, unknown>) => {
    try {
      await api(url, { method: 'PATCH', body: JSON.stringify(body) });
      toast.success(tr('Documento aggiornato.'));
    } catch (e) {
      setExpiry(file.expiryDate || '');
      toast.error(tr('Documento non aggiornato: {{message}}', { message: (e as Error).message }));
    }
    await onChanged();
  };
  const saveExpiry = (e: React.FocusEvent<HTMLInputElement>) => {
    // Una data scritta a metà vale vuota per il browser: non deve togliere quella salvata
    if (e.target.validity.badInput) {
      if (file.expiryDate) { setExpiry(file.expiryDate); toast.info(tr('Data incompleta: resta la scadenza di prima.')); }
      return;
    }
    if (expiry !== (file.expiryDate || '')) void save({ expiryDate: expiry || null });
  };
  const remove = async () => {
    if (!(await confirm({ title: tr('Eliminare questo documento?'), message: tr('"{{name}}" verrà tolto dall\'elenco. Il file resta sul server, nella cartella degli allegati eliminati.', { name: file.originalName }), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(url, { method: 'DELETE' });
      toast.success(tr('Documento eliminato.'));
      await onChanged();
    } catch (e) { toast.error((e as Error).message); }
  };

  return (
    <li className="bg-white border border-line rounded px-2 py-1.5 space-y-1.5">
      <div className="flex items-center gap-2">
        <FileText className="w-4 h-4 text-muted shrink-0" aria-hidden="true" />
        <button type="button" onClick={() => onSelectFile(file)} title={file.originalName} className="flex-1 min-w-0 text-left truncate font-medium text-slate-800 hover:text-brand cursor-pointer">{file.originalName}</button>
        <IconButton onClick={() => onSelectFile(file)} label={tr('Anteprima {{originalName}}', { originalName: file.originalName })} title={tr('Anteprima')}><Eye className="w-3.5 h-3.5" /></IconButton>
        <IconButton onClick={fetchFile} label={tr('Scarica {{originalName}}', { originalName: file.originalName })} title={tr('Scarica')}><Download className="w-3.5 h-3.5" /></IconButton>
        {canEdit && <IconButton danger onClick={() => void remove()} label={tr('Elimina {{originalName}}', { originalName: file.originalName })} title={tr('Elimina')}><Trash2 className="w-3.5 h-3.5" /></IconButton>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select disabled={!canEdit} aria-label={tr('Tipo di documento: {{name}}', { name: file.originalName })} value={file.category} onChange={(e) => void save({ category: e.target.value })} className="w-auto py-1">
          {Object.entries(CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
        <label className="flex items-center gap-1.5 text-muted">{tr('Scade il')}
          {/* Si salva uscendo dal campo: mentre si scrive l'anno la data è ancora incompleta */}
          <Input type="date" disabled={!canEdit} value={expiry} onChange={(e) => setExpiry(e.target.value)} onBlur={saveExpiry} className="w-36 py-1" />
        </label>
      </div>
    </li>
  );
}

/** Documenti di un mandato, di un'agenzia o di un fornitore; con una scadenza compaiono in Oggi e in Scadenze. */
export function RecordFiles({ owner, ownerId, canEdit, title = tr('Documenti') }: { owner: RecordOwner; ownerId: number; canEdit: boolean; title?: string }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<RecordFile[] | null>(null);
  const [preview, setPreview] = useState<RecordFile | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const query = `/api/record-files?owner=${owner}&ownerId=${ownerId}`;
  const load = useCallback(async () => {
    try {
      setFiles((await api<{ files: RecordFile[] }>(query)).files);
      setError('');
    } catch (e) { setError((e as Error).message); }
  }, [query]);
  useEffect(() => { setFiles(null); void load(); }, [load]);

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    const fd = new FormData();
    Array.from(list).forEach((f) => fd.append('files', f));
    setBusy(true);
    try {
      await api(query, { method: 'POST', body: fd });
      toast.success(tr('Documento caricato.'));
    } catch (e) {
      toast.error(tr('Documento non caricato: {{message}}', { message: (e as Error).message }));
    } finally { setBusy(false); }
    await load();
  };

  const previewIdx = preview && files ? files.findIndex((f) => f.id === preview.id) : -1;
  const hasList = Boolean(files && files.length > 1 && previewIdx >= 0);

  return (
    <div className="rounded-md border border-line bg-head p-3 text-xs space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-slate-700 inline-flex items-center gap-1">
          <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
          {title}
          <InfoTip about={title}>{tr('Se indichi la scadenza, il documento compare in Oggi e in Scadenze.')}</InfoTip>
        </span>
        {canEdit && (
          <>
            <Button disabled={busy} onClick={() => input.current?.click()} size="xs"><Upload className="w-3.5 h-3.5" aria-hidden="true" /> {busy ? tr('Caricamento…') : tr('Carica')}</Button>
            <input ref={input} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.bmp,.doc,.docx,.xlsx" className="sr-only" tabIndex={-1} aria-hidden="true"
              onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
          </>
        )}
      </div>
      {error ? <p role="alert" className="text-rose-700">{error}</p> : files && (files.length === 0
        ? <p className="text-muted">{tr('Nessun file.')}</p>
        : <ul className="space-y-1">{files.map((f) => <FileRow key={f.id} file={f} onSelectFile={setPreview} canEdit={canEdit} onChanged={load} />)}</ul>)}
      {preview && (
        <FilePreview
          name={preview.originalName}
          pdf={isPdfName(preview.originalName)}
          viewUrl={`/api/record-files/${preview.id}/view`}
          downloadUrl={`/api/record-files/${preview.id}/download`}
          ocrUrl={isPdfName(preview.originalName) || /\.(jpe?g|png|webp|bmp)$/i.test(preview.originalName) ? `/api/record-files/${preview.id}/ocr` : undefined}
          onPrev={hasList && previewIdx > 0 ? () => setPreview(files![previewIdx - 1]) : undefined}
          onNext={hasList && previewIdx < files!.length - 1 ? () => setPreview(files![previewIdx + 1]) : undefined}
          positionLabel={hasList ? `${previewIdx + 1} / ${files!.length}` : undefined}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}

/** Gli stessi documenti nel pannello laterale, dall'elenco dei mandati. */
export function RecordFilesPanel({ name, onClose, ...files }: { owner: RecordOwner; ownerId: number; canEdit: boolean; name: string; onClose: () => void }) {
  return (
    <SidePanel open title={tr('Documenti')} subtitle={name} onClose={onClose} footer={<Button onClick={onClose}>{tr('Chiudi')}</Button>}>
      <RecordFiles {...files} />
    </SidePanel>
  );
}
