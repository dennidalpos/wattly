import React, { useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText, Image as ImageIcon, Paperclip, Upload } from 'lucide-react';
import { api, apiDownloadBlob } from '../api/client';
import { Button, Dialog, IconButton, useToast } from './ui';
import { tr } from '../i18n';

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
  { value: 'PDA_FIRMATA', label: tr('Contratto firmato') },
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

const isPdf = (m: Row) => /\.pdf$/i.test(String(m.originalName || '')) || String(m.mimeType || '').includes('pdf');
const isImage = (m: Row) => /\.(jpe?g|png|webp|bmp)$/i.test(String(m.originalName || ''));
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
    <Dialog onClose={onClose} aria-label={tr('Anteprima {{originalName}}', { originalName: item.originalName })} className="m-auto w-[calc(100%-2rem)] max-w-4xl max-h-[90dvh] bg-white text-slate-900 rounded-lg overflow-hidden backdrop:bg-black/70">
      <div className="max-h-[90dvh] flex flex-col">
        <div className="px-4 py-3 border-b flex items-center justify-between gap-2">
          <span className="font-semibold text-sm break-all">{item.originalName}</span>
          <div className="flex gap-2 shrink-0">
            <Button onClick={() => apiDownloadBlob(`/api/media/${item.id}/download`, {}, item.originalName)} size="xs">{tr('Scarica')}</Button>
            <Button onClick={onClose} size="xs">{tr('Chiudi')}</Button>
          </div>
        </div>
        <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center">
          {isPdf(item) ? (
            <iframe src={`/api/media/${item.id}/view`} className="w-full h-[75vh] bg-white rounded" title={tr('Anteprima PDF')} />
          ) : isImage(item) ? (
            <img src={`/api/media/${item.id}/view`} alt={item.originalName} className="max-h-[75vh] object-contain rounded shadow" />
          ) : isHeic(item) ? (
            <HeicImage item={item} />
          ) : (
            <div className="text-sm text-slate-600">{tr('Anteprima non disponibile per questo formato: usa Scarica.')}</div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * Allegati accanto ai dati a cui si riferiscono (Fase 33): documento d'identità accanto ai suoi campi,
 * bollette accanto all'utenza, contratto firmato accanto alla pratica. Elenco breve + "Carica".
 */
export function AttachmentBox({ clientId, items, title, uploadCategory, supplyPointId, contractId, onChanged, compact }: {
  clientId: number;
  items: Row[];
  title: string;
  /** Categoria con cui salvare i file caricati da qui */
  uploadCategory: string;
  supplyPointId?: number | null;
  contractId?: number | null;
  onChanged: () => Promise<void> | void;
  /** Versione in riga (tabelle): solo icone */
  compact?: boolean;
}) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);
  const sorted = [...items].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const count = files.length;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('clientId', String(clientId));
      fd.append('category', uploadCategory);
      if (supplyPointId) fd.append('supplyPointId', String(supplyPointId));
      if (contractId) fd.append('contractId', String(contractId));
      Array.from(files).forEach((f) => fd.append('files', f));
      await api('/api/media/upload', { method: 'POST', body: fd });
      toast.success(count === 1 ? tr('Allegato caricato.') : tr('{{n}} allegati caricati.', { n: count }));
      await onChanged();
    } catch (e) {
      toast.error(tr('Allegato non caricato: {{message}}', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const picker = (
    <input ref={input} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.bmp" className="sr-only" tabIndex={-1} aria-hidden="true"
      onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
  );

  if (compact) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        {sorted.map((m) => (
          <button key={m.id} type="button" onClick={() => setPreview(m)} title={m.originalName} aria-label={tr('Apri {{originalName}}', { originalName: m.originalName })}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-field hover:bg-slate-100 cursor-pointer">
            <FileText className="w-3.5 h-3.5" aria-hidden="true" /> {categoryLabel(m.category)}
          </button>
        ))}
        <button type="button" disabled={busy} onClick={() => input.current?.click()} title={tr('Carica: {{title}}', { title })} aria-label={tr('Carica: {{title}}', { title })}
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
              <IconButton onClick={() => apiDownloadBlob(`/api/media/${m.id}/download`, {}, m.originalName)} label={tr('Scarica {{originalName}}', { originalName: m.originalName })} title={tr('Scarica')}><Download className="w-3.5 h-3.5" /></IconButton>
            </li>
          ))}
        </ul>
      )}
      {preview && <MediaPreview item={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
