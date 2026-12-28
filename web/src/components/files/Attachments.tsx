import { useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText, Image as ImageIcon, Paperclip, Trash2, Upload } from 'lucide-react';
import { api } from '../../api/client';
import { useConfirm } from '../ui/ConfirmDialog';
import { FilePreview, isImageName, isPdfName } from './FilePreview';
import { Button, IconButton, Select, useToast } from '../ui';
import { useDownload } from './useDownload';
import { tr } from '../../i18n';

type Row = Record<string, any>;

/** Categorie degli allegati (valore salvato → nome mostrato). */
export const MEDIA_CATEGORIES = [
  { value: 'CI_FRONTE_RETRO', label: tr('Carta d\'identità') },
  { value: 'PATENTE', label: tr('Patente') },
  { value: 'PASSAPORTO', label: tr('Passaporto') },
  { value: 'PERMESSO_SOGGIORNO', label: tr('Permesso di soggiorno') },
  { value: 'TESSERA_SANITARIA', label: tr('Tessera sanitaria') },
  { value: 'VISURA_CAMERALE', label: tr('Visura camerale') },
  { value: 'BOLLETTA_LUCE', label: tr('Bolletta luce') },
  { value: 'BOLLETTA_GAS', label: tr('Bolletta gas') },
  { value: 'SCHEDA_SINTETICA', label: tr('Scheda sintetica') },
  { value: 'PDA_FIRMATA', label: tr('Contratto firmato') },
  { value: 'PRIVACY_FIRMATA', label: tr('Privacy firmata') },
  { value: 'PDA_PRECOMPILATA', label: tr('PDA da firmare') },
  { value: 'CTE_RINNOVO_PMU', label: tr('CTE / rinnovo') },
  { value: 'MODULO_IVA_ACCISE', label: tr('Modulo IVA / accise') },
  { value: 'DELEGA_TITOLO_IMMOBILE', label: tr('Delega / titolo immobile') },
  { value: 'MODULO_UNIVERSALE_PDF', label: tr('Scheda raccolta dati') },
  { value: 'ALTRO', label: tr('Altro') }
];
export const categoryLabel = (v: string) => MEDIA_CATEGORIES.find((c) => c.value === v)?.label || v;

/** Documenti d'identità: compaiono accanto ai dati del documento in Anagrafica. */
export const ID_DOC_CATEGORIES = ['CI_FRONTE_RETRO', 'PATENTE', 'PASSAPORTO', 'PERMESSO_SOGGIORNO', 'TESSERA_SANITARIA'];
export const ID_DOC_CATEGORY_OF: Record<string, string> = { CI: 'CI_FRONTE_RETRO', PATENTE: 'PATENTE', PASSAPORTO: 'PASSAPORTO' };

const isPdf = (m: Row) => isPdfName(String(m.originalName || '')) || String(m.mimeType || '').includes('pdf');
const isImage = (m: Row) => isImageName(String(m.originalName || ''));
const isHeic = (m: Row) => /\.heic$/i.test(String(m.originalName || ''));

/** Foto HEIC: i browser non la disegnano, il server ne prepara una copia JPEG (qualche secondo) o spiega perché non può. */
function HeicImage({ item }: { item: Row }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const left = new AbortController();
    let url = '';
    setSrc('');
    setError('');
    api<Response>(`/api/media/${item.id}/preview`, { signal: left.signal })
      .then((r) => r.blob())
      .then((b) => {
        if (left.signal.aborted) return;
        url = URL.createObjectURL(b);
        setSrc(url);
      })
      .catch((e) => { if (!left.signal.aborted) setError((e as Error).message); });
    return () => { left.abort(); if (url) URL.revokeObjectURL(url); };
  }, [item.id]);
  if (error) return <div role="alert" className="text-sm text-slate-600">{error}</div>;
  if (!src) return <div role="status" className="text-sm text-slate-600">{tr('Preparazione dell\'anteprima…')}</div>;
  return <img src={src} alt={item.originalName} className="max-h-[75vh] object-contain rounded shadow" />;
}

/** Finestra di anteprima di un allegato (PDF o immagine). */
export function MediaPreview({ item, onClose }: { item: Row; onClose: () => void }) {
  return (
    <FilePreview name={item.originalName} pdf={isPdf(item)} viewUrl={`/api/media/${item.id}/view`} downloadUrl={`/api/media/${item.id}/download`} onClose={onClose}>
      {isHeic(item) ? <HeicImage item={item} /> : undefined}
    </FilePreview>
  );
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
 * bollette accanto all'utenza, contratto firmato accanto alla pratica. Elenco breve, "Carica" ed "Elimina".
 */
export function AttachmentBox({ clientId, items, title, uploadCategory, otherCategories, supplyPointId, contractId, linkedTo, onChanged, compact }: {
  clientId: number;
  items: Row[];
  title: string;
  /** Categoria con cui salvare i file caricati da qui */
  uploadCategory: string;
  /** Altre categorie che si caricano da qui: nella versione in riga un elenco le fa scegliere, con `uploadCategory` già scelta */
  otherCategories?: string[];
  supplyPointId?: number | null;
  contractId?: number | null;
  /** Nome della fornitura o della pratica di questo elenco, per la conferma di eliminazione */
  linkedTo?: string;
  onChanged: () => Promise<void> | void;
  /** Versione in riga (tabelle): solo icone */
  compact?: boolean;
}) {
  const toast = useToast();
  const download = useDownload();
  const removeMedia = useRemoveMedia(onChanged);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);
  const [category, setCategory] = useState(uploadCategory);
  const sorted = [...items].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const count = files.length;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('clientId', String(clientId));
      fd.append('category', category);
      if (supplyPointId) fd.append('supplyPointId', String(supplyPointId));
      if (contractId) fd.append('contractId', String(contractId));
      Array.from(files).forEach((f) => fd.append('files', f));
      await api('/api/media/upload', { method: 'POST', body: fd });
      // Il caricamento dopo riparte dalla categoria di sempre
      setCategory(uploadCategory);
      toast.success(count === 1 ? tr('Allegato caricato.') : tr('{{n}} allegati caricati.', { n: count }));
      await onChanged();
    } catch (e) {
      toast.error(tr('Allegato non caricato: {{message}}', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const remove = (m: Row) => removeMedia(m, [
    ...(linkedTo ? [linkedTo] : []),
    ...(m.supplyPointId && !supplyPointId ? [tr('una fornitura')] : []),
    ...(m.contractId && !contractId ? [tr('una pratica')] : [])
  ]);

  const picker = (
    <input ref={input} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.bmp" className="sr-only" tabIndex={-1} aria-hidden="true"
      onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
  );

  if (compact) {
    const uploadTitle = otherCategories ? categoryLabel(category).toLowerCase() : title;
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        {sorted.map((m) => (
          <span key={m.id} className="inline-flex items-stretch rounded border border-field">
            <button type="button" onClick={() => setPreview(m)} title={m.originalName} aria-label={tr('Apri {{originalName}}', { originalName: m.originalName })}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-l hover:bg-slate-100 cursor-pointer">
              <FileText className="w-3.5 h-3.5" aria-hidden="true" /> {categoryLabel(m.category)}
            </button>
            <button type="button" onClick={() => void remove(m)} title={tr('Elimina')} aria-label={tr('Elimina {{originalName}}', { originalName: m.originalName })}
              className="inline-flex items-center px-1 rounded-r border-l border-field text-rose-700 hover:bg-rose-50 cursor-pointer">
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </span>
        ))}
        {otherCategories && (
          <Select aria-label={tr('Documento da caricare')} value={category} onChange={(e) => setCategory(e.target.value)} className="w-auto max-w-40 py-0.5 text-xs">
            {[uploadCategory, ...otherCategories].map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
          </Select>
        )}
        <button type="button" disabled={busy} onClick={() => input.current?.click()} title={tr('Carica: {{title}}', { title: uploadTitle })} aria-label={tr('Carica: {{title}}', { title: uploadTitle })}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-dashed border-field text-muted hover:text-brand hover:border-sky-400 cursor-pointer">
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />{sorted.length === 0 && tr(' Carica')}
        </button>
        {picker}
        {preview && <MediaPreview item={preview} onClose={() => setPreview(null)} />}
      </span>
    );
  }

  return (
    <div className="rounded-md border border-line bg-head p-3 text-xs space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-slate-700 inline-flex items-center gap-1"><Paperclip className="w-3.5 h-3.5" aria-hidden="true" /> {title}</span>
        <Button disabled={busy} onClick={() => input.current?.click()} variant="secondary" size="xs">
          <Upload className="w-3.5 h-3.5" aria-hidden="true" /> {busy ? tr('Caricamento…') : tr('Carica')}
        </Button>
        {picker}
      </div>
      {sorted.length === 0 ? (
        <p className="text-muted">{tr('Nessun file.')}</p>
      ) : (
        <ul className="space-y-1">
          {sorted.map((m) => (
            <li key={m.id} className="flex items-center gap-2 bg-white border border-line rounded px-2 py-1.5">
              {isImage(m) || isHeic(m) ? <ImageIcon className="w-4 h-4 text-muted shrink-0" aria-hidden="true" /> : <FileText className="w-4 h-4 text-muted shrink-0" aria-hidden="true" />}
              <button type="button" onClick={() => setPreview(m)} className="flex-1 min-w-0 text-left truncate font-medium text-slate-800 hover:text-brand cursor-pointer" title={m.originalName}>
                {m.originalName}
              </button>
              <IconButton onClick={() => setPreview(m)} label={tr('Anteprima {{originalName}}', { originalName: m.originalName })} title={tr('Anteprima')}><Eye className="w-3.5 h-3.5" /></IconButton>
              <IconButton onClick={() => download(`/api/media/${m.id}/download`, m.originalName)} label={tr('Scarica {{originalName}}', { originalName: m.originalName })} title={tr('Scarica')}><Download className="w-3.5 h-3.5" /></IconButton>
              <IconButton danger onClick={() => void remove(m)} label={tr('Elimina {{originalName}}', { originalName: m.originalName })} title={tr('Elimina')}><Trash2 className="w-3.5 h-3.5" /></IconButton>
            </li>
          ))}
        </ul>
      )}
      {preview && <MediaPreview item={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
