import { useState } from 'react';
import { Download, Eye, FileSignature, FileText, Image as ImageIcon, Paperclip, Trash2, Upload } from 'lucide-react';
import { isPendingSignatureMedia, MEDIA_CATEGORIES as RAW_MEDIA_CATEGORIES } from '@shared/media-naming';
import { api } from '../../api/client';
import { useConfirm } from '../ui/ConfirmDialog';
import { FilePreview, isImageName, isPdfName, pdfEditsKey } from './FilePreview';
import { ClassifyUploadModal } from './ClassifyUploadModal';
import { ReplaceSignedModal } from './ReplaceSignedModal';
import { AttachmentValidationBadge } from '../records/ValidationBadge';
import { Button, IconButton, useConfirmLeave, useToast } from '../ui';
import { useDownload } from './useDownload';
import { tr } from '../../i18n';

type Row = Record<string, any>;

/** Categorie degli allegati (valore salvato → nome mostrato). */
export const MEDIA_CATEGORIES = RAW_MEDIA_CATEGORIES.map((c) => ({ value: c.value, label: tr(c.label) }));
export const categoryLabel = (v: string) => MEDIA_CATEGORIES.find((c) => c.value === v)?.label || v;

/** Documenti d'identità: compaiono accanto ai dati del documento in Anagrafica. */
export const ID_DOC_CATEGORIES = ['CI_FRONTE_RETRO', 'PATENTE', 'PASSAPORTO', 'PERMESSO_SOGGIORNO', 'TESSERA_SANITARIA'];
export const ID_DOC_CATEGORY_OF: Record<string, string> = { CI: 'CI_FRONTE_RETRO', PATENTE: 'PATENTE', PASSAPORTO: 'PASSAPORTO' };

const isPdf = (m: Row) => isPdfName(String(m.originalName || '')) || String(m.mimeType || '').includes('pdf');
const isImage = (m: Row) => isImageName(String(m.originalName || ''));
const isHeic = (m: Row) => /\.heic$/i.test(String(m.originalName || ''));

/** Finestra di anteprima di un allegato (PDF modificabile e salvabile nel gestionale, immagine con Ctrl+rotella o scheda file). */
export function MediaPreview({ item, items, onSelect, onChanged, onClose }: {
  item: Row;
  items?: Row[];
  onSelect?: (next: Row) => void;
  onChanged?: () => Promise<void> | void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [rev, setRev] = useState(0);
  const isPdfDoc = isPdf(item);
  const idx = items && onSelect ? items.findIndex((x) => x.id === item.id) : -1;
  const hasList = items && onSelect && items.length > 1 && idx >= 0;
  return (
    <FilePreview
      name={item.originalName}
      pdf={isPdfDoc}
      editable={isPdfDoc}
      allowCopySave={isPdfDoc}
      viewUrl={`/api/media/${item.id}/view${rev ? `?v=${rev}` : ''}`}
      downloadUrl={`/api/media/${item.id}/download`}
      ocrUrl={isPdfDoc || isImage(item) || isHeic(item) ? `/api/media/${item.id}/ocr` : undefined}
      heicPreviewUrl={isHeic(item) ? `/api/media/${item.id}/preview` : undefined}
      onPrev={hasList && idx > 0 ? () => onSelect(items[idx - 1]) : undefined}
      onNext={hasList && idx < items.length - 1 ? () => onSelect(items[idx + 1]) : undefined}
      positionLabel={hasList ? `${idx + 1} / ${items.length}` : undefined}
      onSaveEdits={isPdfDoc ? async (edits, mode) => {
        await api(`/api/media/${item.id}/save-edits`, {
          method: 'POST',
          body: JSON.stringify({ ...edits, mode })
        });
        toast.success(mode === 'copy' ? tr('Copia modificata salvata negli allegati.') : tr('Modifiche salvate nel documento.'));
        setRev((r) => r + 1);
        if (onChanged) await onChanged();
      } : undefined}
      onClose={onClose}
    />
  );
}

/** Apre un altro allegato con l'anteprima affiancata: se nel PDF aperto ci sono modifiche non salvate prima si chiede. */
export function useOpenMedia(open: Row | null, setOpen: (m: Row) => void): (m: Row) => void {
  const confirmLeave = useConfirmLeave();
  return (m) => {
    if (!open || open.id === m.id) { setOpen(m); return; }
    void confirmLeave(pdfEditsKey(`/api/media/${open.id}/download`)).then((ok) => { if (ok) setOpen(m); });
  };
}

/** Elimina un allegato dopo la conferma, che dice a quali forniture o pratiche è collegato. */
export function useRemoveMedia(onChanged: () => Promise<void> | void): (m: Row, links: string[]) => Promise<void> {
  const confirm = useConfirm();
  const toast = useToast();
  return async (m, links) => {
    const message = [
      tr('"{{originalName}}" verrà tolto dalla scheda del cliente. Il file resta sul server, nella cartella degli allegati eliminati.', { originalName: m.originalName }),
      ...(links.length > 0 ? [tr('È collegato a: {{links}}.', { links: links.join(', ') })] : [])
    ].join('\n');
    if (!(await confirm({ title: tr('Eliminare questo allegato?'), message, confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/media/${m.id}`, { method: 'DELETE' });
      toast.success(tr('Allegato eliminato.'));
      await onChanged();
    } catch (e) {
      toast.error(tr('Allegato non eliminato: {{message}}', { message: (e as Error).message }));
    }
  };
}

/**
 * Allegati accanto ai dati a cui si riferiscono (Fase 33): documento d'identità accanto ai suoi campi,
 * bollette accanto all'utenza, contratto firmato accanto alla pratica.
 * Il caricamento apre la classificazione obbligatoria + testo libero opzionale prima dell'archiviazione.
 */
export function AttachmentBox({
  clientId,
  items,
  title,
  uploadCategory,
  otherCategories,
  allowedCategories,
  supplyPointId,
  contractId,
  linkedTo,
  onChanged,
  compact,
  required = false,
  requiredReason,
  satisfied
}: {
  clientId: number;
  items: Row[];
  title: string;
  /** Categoria pre-suggerita nel modale di classificazione */
  uploadCategory: string;
  /** Altre categorie consentite in questo riquadro */
  otherCategories?: string[];
  /** Elenco esplicito delle categorie consentite nel menu a tendina del modale */
  allowedCategories?: readonly string[];
  supplyPointId?: number | null;
  contractId?: number | null;
  /** Nome della fornitura o della pratica di questo elenco, per la conferma di eliminazione */
  linkedTo?: string;
  onChanged: () => Promise<void> | void;
  /** Versione in riga (tabelle): solo icone */
  compact?: boolean;
  /** Vero se l'allegato è obbligatorio in questo contesto */
  required?: boolean;
  /** Spiegazione sintetica del perché l'allegato è obbligatorio */
  requiredReason?: string;
  /** Override per considerare soddisfatto l'obbligo (es. privacy soddisfatta anche da contratto firmato) */
  satisfied?: boolean;
}) {
  const download = useDownload();
  const removeMedia = useRemoveMedia(onChanged);
  const [preview, setPreview] = useState<Row | null>(null);
  const openPreview = useOpenMedia(preview, setPreview);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [replacing, setReplacing] = useState<Row | null>(null);
  const sorted = [...items].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const present = satisfied !== undefined ? satisfied : sorted.length > 0;
  const missingRequired = required && !present;
  const modalAllowed = allowedCategories || (otherCategories ? [uploadCategory, ...otherCategories] : undefined);

  const remove = (m: Row) => removeMedia(m, [
    ...(linkedTo ? [linkedTo] : []),
    ...(m.supplyPointId && !supplyPointId ? [tr('una fornitura')] : []),
    ...(m.contractId && !contractId ? [tr('una pratica')] : [])
  ]);

  const canMarkSigned = (m: Row) => isPendingSignatureMedia(m);

  if (compact) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        {sorted.map((m) => (
          <span key={m.id} className="inline-flex items-stretch rounded border border-field">
            <button type="button" onClick={() => openPreview(m)} title={m.originalName} aria-label={tr('Apri {{originalName}}', { originalName: m.originalName })}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-l hover:bg-slate-100 cursor-pointer ${canMarkSigned(m) ? 'bg-amber-50 text-amber-900' : (m.category === 'PDA_FIRMATA' || m.category === 'CTE_FIRMATA') ? 'bg-emerald-50 text-emerald-900' : ''}`}>
              <FileText className="w-3.5 h-3.5" aria-hidden="true" /> {categoryLabel(m.category)}
            </button>
            {canMarkSigned(m) && (
              <button type="button" onClick={() => setReplacing(m)} title={tr('Importa firmato (sostituisce la bozza non firmata)')} aria-label={tr('Importa firmato per {{originalName}}', { originalName: m.originalName })}
                className="inline-flex items-center px-1 border-l border-field text-emerald-700 hover:bg-emerald-50 cursor-pointer">
                <FileSignature className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
            <button type="button" onClick={() => void remove(m)} title={tr('Elimina')} aria-label={tr('Elimina {{originalName}}', { originalName: m.originalName })}
              className="inline-flex items-center px-1 rounded-r border-l border-field text-rose-700 hover:bg-rose-50 cursor-pointer">
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </span>
        ))}
        {missingRequired && (
          <AttachmentValidationBadge present={false} required missingText={requiredReason || tr('Obbligatorio mancante')} />
        )}
        <button type="button" onClick={() => setUploadOpen(true)} title={tr('Carica: {{title}}', { title })} aria-label={tr('Carica: {{title}}', { title })}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-dashed cursor-pointer ${
            missingRequired
              ? 'border-rose-400 bg-rose-50 text-rose-800 hover:bg-rose-100'
              : 'border-field text-muted hover:text-brand hover:border-brand'
          }`}>
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />{sorted.length === 0 && tr(' Carica')}
        </button>
        {uploadOpen && (
          <ClassifyUploadModal
            mode="upload"
            clientId={clientId}
            title={tr('Carica: {{title}}', { title })}
            defaultCategory={uploadCategory}
            allowedCategories={modalAllowed}
            supplyPointId={supplyPointId}
            contractId={contractId}
            onDone={onChanged}
            onClose={() => setUploadOpen(false)}
          />
        )}
        {preview && <MediaPreview item={preview} items={sorted} onSelect={setPreview} onChanged={onChanged} onClose={() => setPreview(null)} />}
        {replacing && <ReplaceSignedModal item={replacing} onDone={onChanged} onClose={() => setReplacing(null)} />}
      </span>
    );
  }

  return (
    <div className={`rounded-md border p-3 text-xs space-y-2 ${
      missingRequired
        ? 'border-rose-400 bg-rose-50/40'
        : present && required
          ? 'border-emerald-300 bg-emerald-50/20'
          : 'border-line bg-head'
    }`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="font-semibold text-slate-700 inline-flex items-center gap-1">
          <Paperclip className="w-3.5 h-3.5" aria-hidden="true" /> {title}
        </span>
        <Button onClick={() => setUploadOpen(true)} variant="secondary" size="xs">
          <Upload className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Carica')}
        </Button>
      </div>
      {/* Mancante: il motivo sta scritto una volta sola, qui */}
      {(required || present) && (
        <div>
          <AttachmentValidationBadge
            present={present}
            required={required}
            missingText={requiredReason || tr('Allegato obbligatorio mancante')}
            presentText={tr('Allegato presente')}
          />
        </div>
      )}
      {sorted.length === 0 ? !missingRequired && <p className="text-muted">{tr('Nessun file.')}</p> : (
        <ul className="space-y-1">
          {sorted.map((m) => (
            <li key={m.id} className="flex items-center gap-2 bg-white border border-line rounded px-2 py-1.5">
              {isImage(m) || isHeic(m) ? <ImageIcon className="w-4 h-4 text-muted shrink-0" aria-hidden="true" /> : <FileText className="w-4 h-4 text-muted shrink-0" aria-hidden="true" />}
              <button type="button" onClick={() => openPreview(m)} className="flex-1 min-w-0 text-left truncate font-medium text-slate-800 hover:text-brand cursor-pointer" title={m.originalName}>
                {m.originalName}
              </button>
              {canMarkSigned(m) && (
                <>
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold shrink-0">{tr('Da firmare')}</span>
                  <Button size="xs" variant="secondary" onClick={() => setReplacing(m)} icon={<FileSignature className="w-3.5 h-3.5 text-emerald-700" />}>
                    {tr('Importa firmato')}
                  </Button>
                </>
              )}
              <IconButton onClick={() => openPreview(m)} label={tr('Anteprima {{originalName}}', { originalName: m.originalName })} title={tr('Anteprima')}><Eye className="w-3.5 h-3.5" /></IconButton>
              <IconButton onClick={() => download(`/api/media/${m.id}/download`, m.originalName)} label={tr('Scarica {{originalName}}', { originalName: m.originalName })} title={tr('Scarica')}><Download className="w-3.5 h-3.5" /></IconButton>
              <IconButton danger onClick={() => void remove(m)} label={tr('Elimina {{originalName}}', { originalName: m.originalName })} title={tr('Elimina')}><Trash2 className="w-3.5 h-3.5" /></IconButton>
            </li>
          ))}
        </ul>
      )}
      {uploadOpen && (
        <ClassifyUploadModal
          mode="upload"
          clientId={clientId}
          title={tr('Carica: {{title}}', { title })}
          defaultCategory={uploadCategory}
          allowedCategories={modalAllowed}
          supplyPointId={supplyPointId}
          contractId={contractId}
          onDone={onChanged}
          onClose={() => setUploadOpen(false)}
        />
      )}
      {preview && <MediaPreview item={preview} items={sorted} onSelect={setPreview} onChanged={onChanged} onClose={() => setPreview(null)} />}
      {replacing && <ReplaceSignedModal item={replacing} onDone={onChanged} onClose={() => setReplacing(null)} />}
    </div>
  );
}
