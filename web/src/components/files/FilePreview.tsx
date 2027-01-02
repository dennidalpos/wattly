import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Loader2,
  Maximize2,
  Minimize2,
  PanelRight,
  Printer,
  RotateCw,
  ScanText,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import { isWebAddress } from '@shared/validators';
import { api, saveAs } from '../../api/client';
import { copyText } from '../../lib/clipboard';
import { useLatest } from '../../lib/useLatest';
import { useMedia } from '../../lib/useMedia';
import { tr } from '../../i18n';
import { useSupportCapture } from '../support/SupportCaptureContext';
import { Button, buttonClass, Dialog, IconButton, useConfirmLeave, useToast, useUnsavedChanges } from '../ui';
import { ImageView, type OcrWordBox } from './ImageView';
import { PdfInteractiveViewer, type PdfEditsPayload } from './PdfInteractiveViewer';
import { useDownload } from './useDownload';

export const isPdfName = (name: string) => /\.pdf$/i.test(name);
export const isImageName = (name: string) => /\.(jpe?g|png|webp|bmp)$/i.test(name);

interface OcrChip { label: string; value: string }
interface OcrResult {
  text: string;
  page: number;
  totalPages: number;
  words: OcrWordBox[];
  chips: OcrChip[];
  engine: 'windows-ocr' | 'pdf-text' | 'tesseract';
}

/** Chiave delle modifiche non salvate di un PDF aperto: chi apre un altro file accanto chiede prima con `useConfirmLeave`. */
export const pdfEditsKey = (downloadUrl: string) => `pdf-edits:${downloadUrl}`;

const SIZE_KEY = 'wattly.docViewerSize';
const DOCK_KEY = 'wattly.docViewerDocked';
interface ViewerSize { width: number; height: number }
const DEFAULT_SIZE: ViewerSize = { width: 1100, height: 820 };
const MIN_SIZE: ViewerSize = { width: 460, height: 360 };
const MARGIN = 16;
const KEY_STEP = 40;

function clampSize({ width, height }: ViewerSize): ViewerSize {
  const fit = (v: number, min: number, room: number) => Math.round(Math.min(room - MARGIN, Math.max(min, v)));
  return { width: fit(width, MIN_SIZE.width, window.innerWidth), height: fit(height, MIN_SIZE.height, window.innerHeight) };
}

function savedSize(): ViewerSize {
  try {
    const { width, height } = JSON.parse(localStorage.getItem(SIZE_KEY) || '{}') as Partial<ViewerSize>;
    if (Number.isFinite(width) && Number.isFinite(height)) return { width: Math.max(MIN_SIZE.width, width!), height: Math.max(MIN_SIZE.height, height!) };
  } catch { /* preferenza locale illeggibile */ }
  return DEFAULT_SIZE;
}

function saveSize(size: ViewerSize): void {
  try { localStorage.setItem(SIZE_KEY, JSON.stringify(size)); } catch { /* memoria non disponibile */ }
}

function savedDockWidth(): number {
  try {
    const n = Number(JSON.parse(localStorage.getItem(DOCK_KEY) || '{}').width);
    if (Number.isFinite(n)) return Math.max(360, Math.min(window.innerWidth - 120, n));
  } catch { /* ignore */ }
  return Math.min(620, Math.round(window.innerWidth * 0.46));
}

function saveDockWidth(width: number): void {
  try { localStorage.setItem(DOCK_KEY, JSON.stringify({ width })); } catch { /* ignore */ }
}

function drawTurned(img: HTMLImageElement, rotation: number): HTMLCanvasElement {
  const { naturalWidth: w, naturalHeight: h } = img;
  const sideways = rotation % 180 !== 0;
  const canvas = document.createElement('canvas');
  canvas.width = sideways ? h : w;
  canvas.height = sideways ? w : h;
  const g = canvas.getContext('2d')!;
  g.translate(canvas.width / 2, canvas.height / 2);
  g.rotate((rotation * Math.PI) / 180);
  g.drawImage(img, -w / 2, -h / 2);
  return canvas;
}

function printImage(canvas: HTMLCanvasElement, name: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  frame.srcdoc = '<!doctype html><style>@page{margin:10mm}body{margin:0}canvas{display:block;margin:auto;max-width:100%;max-height:98vh}</style>';
  frame.onload = () => {
    const page = frame.contentWindow!;
    page.document.title = name;
    page.document.body.append(canvas);
    page.addEventListener('afterprint', () => { setTimeout(() => frame.remove()); });
    page.focus();
    page.print();
  };
  document.body.append(frame);
}

function useConverted(url: string | undefined): { src: string; error: string } {
  const [state, setState] = useState({ src: '', error: '' });
  useEffect(() => {
    setState({ src: '', error: '' });
    if (!url) return;
    const left = new AbortController();
    let src = '';
    api<Response>(url, { signal: left.signal })
      .then((r) => r.blob())
      .then((b) => {
        if (left.signal.aborted) return;
        src = URL.createObjectURL(b);
        setState({ src, error: '' });
      })
      .catch((e) => { if (!left.signal.aborted) setState({ src: '', error: (e as Error).message }); });
    return () => { left.abort(); if (src) URL.revokeObjectURL(src); };
  }, [url]);
  return state;
}

const extOf = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot >= 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : 'FILE';
};

const ENGINE_LABEL: Record<OcrResult['engine'], string> = {
  'windows-ocr': 'Windows OCR (locale)',
  'pdf-text': 'Testo nativo PDF',
  tesseract: 'Tesseract OCR (locale)'
};

/**
 * Finestra di anteprima dedicata in-app per ogni allegato (PDF, immagini, HEIC e altri formati):
 * - zoom con Ctrl+rotella, scroll naturale con rotella, rotazione 90°;
 * - pulsante Screenshot integrato;
 * - OCR locale on-demand (Windows OCR / Tesseract) con testo selezionabile sull'immagine/scansione e chip copia-rapida;
 * - modalità «Affianca alla scheda» (non bloccante) per trascrivere dati senza chiudere/riaprire mai la preview.
 */
export function FilePreview({
  name,
  viewUrl,
  downloadUrl,
  ocrUrl,
  originalUrl,
  heicPreviewUrl,
  pdf = isPdfName(name),
  editable = false,
  allowCopySave = false,
  allowDownloadEdits = false,
  onSaveEdits,
  onPrev: prev,
  onNext: next,
  positionLabel,
  onClose: close
}: {
  name: string;
  viewUrl: string;
  downloadUrl: string;
  /** Endpoint POST che restituisce `{ text, page, totalPages, words, chips, engine }` per la lettura testo locale. */
  ocrUrl?: string;
  originalUrl?: string | null;
  heicPreviewUrl?: string;
  pdf?: boolean;
  editable?: boolean;
  allowCopySave?: boolean;
  allowDownloadEdits?: boolean;
  onSaveEdits?: (edits: PdfEditsPayload, mode: 'overwrite' | 'copy' | 'download') => Promise<void>;
  onPrev?: () => void;
  onNext?: () => void;
  positionLabel?: string;
  onClose: () => void;
}) {
  const download = useDownload();
  const toast = useToast();
  const { startCapture } = useSupportCapture();
  const image = useRef<HTMLImageElement>(null);
  const [size, setSize] = useState(savedSize);
  const [maximized, setMaximized] = useState(false);
  const [edited, setEdited] = useState(false);
  const [wantsDock, setDocked] = useState(false);
  // Sul telefono non resta spazio per la pagina accanto; girandolo, un PDF con modifiche resta dov'è per non perderle
  const wide = useMedia('(min-width: 768px)');
  const docked = wantsDock && (wide || edited);
  const [dockWidth, setDockWidth] = useState(savedDockWidth);
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [imageState, setImageState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [pdfPage, setPdfPage] = useState(1);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [ocrData, setOcrData] = useState<OcrResult | null>(null);
  const heic = useConverted(heicPreviewUrl);
  const startOcr = useLatest();
  const confirmLeave = useConfirmLeave();
  useUnsavedChanges(pdfEditsKey(downloadUrl), edited, undefined, name);
  /** Chiudere, cambiare file o spostare l'anteprima ricarica il PDF: con modifiche non salvate prima si chiede. */
  const guarded = (go: () => void) => () => { void confirmLeave(pdfEditsKey(downloadUrl)).then((ok) => { if (ok) go(); }); };
  const onClose = guarded(close);
  const onPrev = prev && guarded(prev);
  const onNext = next && guarded(next);

  useEffect(() => {
    startOcr(); // la lettura del documento di prima non finisce su questo
    setOcrBusy(false);
    setZoom(100);
    setRotation(0);
    setImageState('loading');
    setPdfPage(1);
    setOcrData(null);
    setOcrOpen(false);
  }, [viewUrl, name, startOcr]);

  const drag = useRef<{ x: number; y: number; from: ViewerSize; edge: 'right' | 'bottom' | 'corner'; now: ViewerSize } | null>(null);
  const dockDrag = useRef<{ x: number; from: number; now: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const isImage = !pdf && (isImageName(name) || Boolean(heicPreviewUrl));
  const imageSrc = heicPreviewUrl ? heic.src : viewUrl;
  const imageReady = isImage && imageState === 'ready';
  const hasLink = !viewUrl.startsWith('blob:');
  const canOcr = Boolean(ocrUrl && (pdf || isImage));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable]')) return;
      if (target?.getAttribute('aria-label')?.startsWith('Ridimensiona')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (docked && e.key === 'Escape') {
        // Esc chiude solo ciò che sta in primo piano: una finestra o un elenco aperti sopra la pagina vengono prima
        if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
        e.preventDefault();
        onClose();
        return;
      }
      if (!docked && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        setMaximized((m) => !m);
      } else if (e.key === 'ArrowLeft' && onPrev && !docked) {
        e.preventDefault();
        onPrev();
      } else if (e.key === 'ArrowRight' && onNext && !docked) {
        e.preventDefault();
        onNext();
      } else if (isImage && imageReady && !docked) {
        if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom((z) => Math.min(400, z + 25)); }
        else if (e.key === '-') { e.preventDefault(); setZoom((z) => Math.max(25, z - 25)); }
        else if (e.key === '0') { e.preventDefault(); setZoom(100); }
        else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); setRotation((r) => (r + 90) % 360); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Affiancata, la pagina si restringe: «Salva» e i campi di destra non restano coperti
  useLayoutEffect(() => {
    if (!docked) return;
    const root = document.documentElement.style;
    root.setProperty('--dock-w', `calc(${dockWidth}px + 0.5rem)`);
    return () => { root.removeProperty('--dock-w'); };
  }, [docked, dockWidth]);

  const handle = (edge: 'right' | 'bottom' | 'corner') => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const box = e.currentTarget.closest('dialog')!.getBoundingClientRect();
      drag.current = { x: e.clientX, y: e.clientY, from: { width: box.width, height: box.height }, edge, now: size };
      setDragging(true);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      const next = clampSize({ width: d.from.width + 2 * (e.clientX - d.x), height: d.from.height + 2 * (e.clientY - d.y) });
      d.now = { width: edge === 'bottom' ? size.width : next.width, height: edge === 'right' ? size.height : next.height };
      setSize(d.now);
    },
    onLostPointerCapture: () => {
      if (drag.current) saveSize(drag.current.now);
      drag.current = null;
      setDragging(false);
    }
  });

  const resizeByKey = (e: React.KeyboardEvent) => {
    const [x, y] = ({ ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] } as Record<string, [number, number]>)[e.key] ?? [0, 0];
    if (!x && !y) return;
    e.preventDefault();
    const shown = clampSize(size);
    const next = clampSize({ width: shown.width + x * KEY_STEP, height: shown.height + y * KEY_STEP });
    setSize(next);
    saveSize(next);
  };

  const runOcr = async () => {
    if (!ocrUrl) return;
    const isLast = startOcr();
    setOcrBusy(true);
    setOcrOpen(true);
    try {
      const r = await api<OcrResult>(ocrUrl, {
        method: 'POST',
        body: JSON.stringify({ page: pdf ? pdfPage : 1 })
      });
      if (!isLast()) return;
      setOcrData(r);
      if (!r.text.trim()) toast.info(tr('Nessun testo leggibile trovato in questa pagina.'));
    } catch (e) {
      if (isLast()) toast.error(tr('Lettura testo non riuscita: {{message}}', { message: (e as Error).message }));
    } finally {
      if (isLast()) setOcrBusy(false);
    }
  };

  const copyValue = async (val: string, label: string) => {
    if (await copyText(val)) toast.success(tr('{{label}} copiato: {{val}}', { label, val }));
    else toast.error(tr('Impossibile copiare negli appunti.'));
  };

  const save = () => { if (hasLink) void download(downloadUrl, name); else saveAs(downloadUrl, name); };

  const copy = async () => {
    if (imageReady && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      try {
        const canvas = drawTurned(image.current!, rotation);
        const png = await new Promise<Blob>((done, fail) => { canvas.toBlob((b) => { if (b) done(b); else fail(new Error('png')); }, 'image/png'); });
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        toast.success(tr('Immagine copiata negli appunti.'));
        return;
      } catch { /* negato dal browser: si copia il collegamento */ }
    }
    if (await copyText(new URL(viewUrl, window.location.origin).href)) toast.success(tr('Collegamento al documento copiato.'));
    else toast.error(tr('Impossibile copiare negli appunti.'));
  };

  const print = () => {
    if (isImage) { printImage(drawTurned(image.current!, rotation), name); return; }
    try {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
      frame.src = viewUrl;
      frame.onload = () => {
        try {
          frame.contentWindow?.focus();
          frame.contentWindow?.print();
          setTimeout(() => frame.remove(), 60_000);
        } catch {
          frame.remove();
          toast.error(tr('Da qui non si può stampare: usa Salva e stampa il file.'));
        }
      };
      document.body.append(frame);
    } catch {
      toast.error(tr('Da qui non si può stampare: usa Salva e stampa il file.'));
    }
  };

  const toggleMaximized = () => { if (docked) guarded(() => { setDocked(false); setMaximized(true); })(); else setMaximized((m) => !m); };
  const toggleDocked = guarded(() => { setMaximized(false); setDocked((d) => !d); });
  const message = (role: 'alert' | 'status', text: string) => <div role={role} className="m-auto p-3 text-sm text-slate-600">{text}</div>;
  const ext = extOf(name);
  const NonPreviewIcon = /^(XLS|CSV)/i.test(ext) ? FileSpreadsheet : FileText;

  const content = (
    <div className="h-full w-full flex flex-col min-h-0">
      <div
        className="px-3 py-2 border-b border-line bg-head flex flex-wrap items-center justify-between gap-2 shrink-0"
        onDoubleClick={(e) => { if (!docked && !(e.target as HTMLElement).closest('button, a')) toggleMaximized(); }}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1 basis-40">
          {(onPrev || onNext) && (
            <div className="flex items-center gap-0.5 shrink-0">
              <IconButton label={tr('Allegato precedente')} disabled={!onPrev} onClick={onPrev}><ChevronLeft className="w-4 h-4" /></IconButton>
              {positionLabel && <span className="text-xs text-muted tabular-nums px-0.5 select-none">{positionLabel}</span>}
              <IconButton label={tr('Allegato successivo')} disabled={!onNext} onClick={onNext}><ChevronRight className="w-4 h-4" /></IconButton>
              <span className="w-px h-5 bg-line mx-0.5" aria-hidden="true" />
            </div>
          )}
          <span className="font-semibold text-sm text-slate-900 truncate min-w-16 select-none" title={name}>{name}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {isImage && (
            <>
              <IconButton label={tr('Riduci zoom')} disabled={!imageReady || zoom <= 25} onClick={() => setZoom((z) => Math.max(25, z - 25))}><ZoomOut className="w-4 h-4" /></IconButton>
              <button
                type="button"
                onClick={() => setZoom(100)}
                title={tr('Adatta alla finestra (Ctrl+rotella per zoom, rotella per scorrere)')}
                className="px-1.5 py-1 rounded text-xs font-medium tabular-nums text-slate-700 hover:bg-slate-100 cursor-pointer min-w-12 focus-ring"
              >
                {zoom}%
              </button>
              <IconButton label={tr('Aumenta zoom')} disabled={!imageReady || zoom >= 400} onClick={() => setZoom((z) => Math.min(400, z + 25))}><ZoomIn className="w-4 h-4" /></IconButton>
              <IconButton label={tr('Ruota 90°')} disabled={!imageReady} onClick={() => setRotation((r) => (r + 90) % 360)}><RotateCw className="w-4 h-4" /></IconButton>
              <span className="w-px h-5 bg-line mx-1" aria-hidden="true" />
            </>
          )}
          {canOcr && (
            <Button
              size="xs"
              variant={ocrOpen ? 'primary' : 'secondary'}
              loading={ocrBusy}
              onClick={() => (ocrOpen && ocrData && (!pdf || ocrData.page === pdfPage) ? setOcrOpen(false) : void runOcr())}
              icon={<ScanText className="w-3.5 h-3.5" aria-hidden="true" />}
              title={tr('Legge il testo di questa pagina in locale (senza servizi esterni) e lo rende selezionabile')}
            >
              {tr('Leggi testo')}
            </Button>
          )}
          <Button
            size="xs"
            onClick={startCapture}
            icon={<Camera className="w-3.5 h-3.5" aria-hidden="true" />}
            title={tr('Acquisisci uno screenshot di questa anteprima')}
          >
            {tr('Screenshot')}
          </Button>
          {(wide || docked) && <Button
            size="xs"
            variant={docked ? 'primary' : 'secondary'}
            onClick={toggleDocked}
            icon={<PanelRight className="w-3.5 h-3.5" aria-hidden="true" />}
            title={tr('Affianca alla scheda senza chiudere: permette di cliccare e incollare i dati nei campi sotto')}
          >
            {docked ? tr('Centra') : tr('Affianca')}
          </Button>}
          {hasLink && (
            <Button onClick={() => void copy()} size="xs" title={isImage ? undefined : tr('Copia il collegamento al documento')} icon={<Copy className="w-3.5 h-3.5" aria-hidden="true" />}>{tr('Copia')}</Button>
          )}
          <Button onClick={save} size="xs" icon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}>{tr('Salva')}</Button>
          {(pdf || isImage) && (
            <Button onClick={print} disabled={isImage && !imageReady} size="xs" icon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}>{tr('Stampa')}</Button>
          )}
          {isWebAddress(originalUrl) && (
            <a href={originalUrl!} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'xs')}>
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Apri originale sul web')}
            </a>
          )}
          <IconButton label={maximized ? tr('Ripristina dimensione') : tr('Ingrandisci finestra')} onClick={toggleMaximized}>
            {maximized ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </IconButton>
          <Button onClick={onClose} size="xs" icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}>{tr('Chiudi')}</Button>
        </div>
      </div>

      <div className="relative flex-1 min-h-0 flex max-md:flex-col bg-slate-100">
        {pdf ? (
          <PdfInteractiveViewer
            src={viewUrl}
            editable={editable}
            allowCopySave={allowCopySave}
            allowDownloadEdits={allowDownloadEdits}
            ocrPageWords={ocrData ? { page: ocrData.page, words: ocrData.words } : null}
            onPageChange={setPdfPage}
            onDirtyChange={setEdited}
            onSaveEdits={onSaveEdits}
          />
        ) : heic.error ? message('alert', heic.error)
          : imageState === 'failed' ? message('alert', tr('Il documento non si può mostrare: usa Salva.'))
            : isImage && !imageSrc ? message('status', tr('Preparazione dell\'anteprima…'))
              : isImage ? (
                <ImageView
                  ref={image}
                  src={imageSrc}
                  name={name}
                  zoom={zoom}
                  rotation={rotation}
                  ocrWords={ocrData?.words}
                  onZoomChange={setZoom}
                  onState={setImageState}
                />
              ) : (
                <div role="status" className="m-auto max-w-md w-full p-6 text-center space-y-4">
                  <div className="mx-auto w-14 h-14 rounded-xl bg-white border border-line shadow-xs flex items-center justify-center">
                    <NonPreviewIcon className="w-7 h-7 text-brand" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <div className="inline-block px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-mono text-[11px] font-semibold">{ext}</div>
                    <div className="font-semibold text-sm text-slate-900 break-all">{name}</div>
                    <p className="text-xs text-muted">{tr('Anteprima grafica non disponibile per questo formato. Puoi scaricare il file per aprirlo con il programma predefinito.')}</p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button variant="primary" onClick={save} icon={<Download className="w-4 h-4" aria-hidden="true" />}>{tr('Scarica file')}</Button>
                    {hasLink && <Button onClick={() => void copy()} icon={<Copy className="w-4 h-4" aria-hidden="true" />}>{tr('Copia collegamento')}</Button>}
                    {isWebAddress(originalUrl) && (
                      <a href={originalUrl!} target="_blank" rel="noreferrer" className={buttonClass('secondary')}>
                        <ExternalLink className="w-4 h-4" aria-hidden="true" /> {tr('Apri originale sul web')}
                      </a>
                    )}
                  </div>
                </div>
              )}

        {ocrOpen && (
          <aside className="w-72 max-w-[45%] max-md:w-full max-md:max-w-none max-md:h-1/2 shrink-0 border-l max-md:border-l-0 max-md:border-t border-line bg-white flex flex-col min-h-0 text-xs">
            <div className="px-3 py-2 border-b border-line bg-head flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900">{tr('Testo letto (OCR)')}</div>
                {ocrData && <div className="text-[10px] text-muted">{ENGINE_LABEL[ocrData.engine]}{pdf ? ` · ${tr('Pag. {{n}}', { n: ocrData.page })}` : ''}</div>}
              </div>
              <div className="flex items-center gap-1">
                {pdf && (
                  <Button size="xs" disabled={ocrBusy} onClick={() => void runOcr()} title={tr('Rileggi la pagina corrente')}>
                    {tr('Pag. {{n}}', { n: pdfPage })}
                  </Button>
                )}
                <IconButton label={tr('Chiudi pannello OCR')} onClick={() => setOcrOpen(false)}><X className="w-3.5 h-3.5" /></IconButton>
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3">
              {ocrBusy ? (
                <div className="py-8 flex flex-col items-center gap-2 text-muted">
                  <Loader2 className="w-5 h-5 animate-spin text-brand" aria-hidden="true" />
                  <span>{tr('Lettura testo in corso…')}</span>
                </div>
              ) : ocrData ? (
                <>
                  {ocrData.chips.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-700">{tr('Dati rilevati (clic per copiare)')}</div>
                      <div className="flex flex-wrap gap-1">
                        {ocrData.chips.map((c, i) => (
                          <button
                            key={`${c.label}-${c.value}-${i}`}
                            type="button"
                            onClick={() => void copyValue(c.value, c.label)}
                            className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 hover:bg-sky-100 px-1.5 py-0.5 text-[11px] cursor-pointer text-left max-w-full"
                            title={tr('Copia {{val}}', { val: c.value })}
                          >
                            <span className="font-semibold text-brand-strong shrink-0">{c.label}:</span>
                            <span className="font-mono text-slate-900 truncate">{c.value}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5 flex flex-col">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-700">{tr('Testo completo')}</span>
                      <Button size="xs" onClick={() => void copyValue(ocrData.text, tr('Testo'))} icon={<Copy className="w-3 h-3" />}>
                        {tr('Copia tutto')}
                      </Button>
                    </div>
                    <textarea
                      readOnly
                      value={ocrData.text}
                      rows={16}
                      className="w-full rounded border border-field bg-slate-50 p-2 font-mono text-[11px] leading-relaxed text-slate-900 select-text focus:outline-none focus:ring-1 focus:ring-brand"
                    />
                  </div>
                </>
              ) : (
                <div className="text-muted py-4">{tr('Premi «Leggi testo» per estrarre i dati dalla pagina.')}</div>
              )}
            </div>
          </aside>
        )}

        {dragging && <div className="absolute inset-0 z-20" aria-hidden="true" />}
      </div>
    </div>
  );

  // Modalità affiancata non bloccante: l'utente può cliccare e incollare nei campi sotto senza chiudere l'anteprima
  if (docked) {
    return createPortal(
      <div
        role="complementary"
        aria-label={tr('Anteprima affiancata {{originalName}}', { originalName: name })}
        style={{ width: dockWidth, top: 'calc(var(--topbar-h, 102px) + 0.5rem)', bottom: '0.5rem', right: '0.5rem' }}
        className="fixed z-40 bg-white text-slate-900 rounded-lg shadow-2xl border-2 border-brand overflow-hidden flex flex-col"
      >
        <div
          aria-hidden="true"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            dockDrag.current = { x: e.clientX, from: dockWidth, now: dockWidth };
            setDragging(true);
          }}
          onPointerMove={(e) => {
            const d = dockDrag.current;
            if (!d) return;
            const next = Math.max(360, Math.min(window.innerWidth - 160, d.from + (d.x - e.clientX)));
            d.now = next;
            setDockWidth(next);
          }}
          onLostPointerCapture={() => {
            if (dockDrag.current) saveDockWidth(dockDrag.current.now);
            dockDrag.current = null;
            setDragging(false);
          }}
          className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize z-30 hover:bg-brand/20"
        />
        {content}
      </div>,
      document.body
    );
  }

  return (
    <Dialog
      onClose={onClose}
      aria-label={tr('Anteprima {{originalName}}', { originalName: name })}
      style={maximized ? { width: '100vw', height: '100dvh' } : size}
      className="m-auto p-0 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-1rem)] bg-white text-slate-900 rounded-lg shadow-2xl border border-line overflow-hidden backdrop:bg-black/70"
    >
      {content}
      {!maximized && (
        <>
          <div {...handle('right')} aria-hidden="true" className="absolute top-12 bottom-4 right-0 w-1.5 cursor-ew-resize touch-none z-30" />
          <div {...handle('bottom')} aria-hidden="true" className="absolute left-3 right-4 bottom-0 h-1.5 cursor-ns-resize touch-none z-30" />
          <button
            type="button"
            {...handle('corner')}
            onKeyDown={resizeByKey}
            aria-label={tr('Ridimensiona: trascina o usa le frecce')}
            title={tr('Ridimensiona: trascina o usa le frecce')}
            className="absolute right-0 bottom-0 w-6 h-6 cursor-nwse-resize touch-none z-30 flex items-end justify-end p-0.5 rounded text-muted hover:text-slate-800 focus-ring-inset"
          >
            <svg viewBox="0 0 10 10" className="w-3 h-3" aria-hidden="true">
              <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </>
      )}
    </Dialog>
  );
}
