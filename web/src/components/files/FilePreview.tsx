import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Download, ExternalLink, Maximize2, Minimize2, Printer, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { api } from '../../api/client';
import { copyText } from '../../lib/clipboard';
import { tr } from '../../i18n';
import { Button, buttonClass, Dialog, IconButton, useToast } from '../ui';
import { useDownload } from './useDownload';

export const isPdfName = (name: string) => /\.pdf$/i.test(name);
export const isImageName = (name: string) => /\.(jpe?g|png|webp|bmp)$/i.test(name);
/** Formati che il browser apre da solo; gli altri (Excel, Word…) si scaricano. */
export const canPreview = (name: string) => isPdfName(name) || isImageName(name);

const SIZE_KEY = 'wattly.docViewerSize';
const MIN_W = 460;
const MIN_H = 360;

interface ViewerSize { width: number; height: number }

function clampSize(size: ViewerSize): ViewerSize {
  const maxW = Math.max(MIN_W, window.innerWidth - 24);
  const maxH = Math.max(MIN_H, window.innerHeight - 24);
  return {
    width: Math.round(Math.min(maxW, Math.max(MIN_W, size.width))),
    height: Math.round(Math.min(maxH, Math.max(MIN_H, size.height)))
  };
}

function initialSize(): ViewerSize {
  const fallback = { width: Math.min(1100, window.innerWidth - 48), height: Math.min(820, window.innerHeight - 48) };
  try {
    const raw = JSON.parse(localStorage.getItem(SIZE_KEY) || 'null') as Partial<ViewerSize> | null;
    if (raw && typeof raw.width === 'number' && typeof raw.height === 'number' && Number.isFinite(raw.width) && Number.isFinite(raw.height)) {
      return clampSize({ width: raw.width, height: raw.height });
    }
  } catch { /* preferenza locale illeggibile */ }
  return clampSize(fallback);
}

function saveSize(size: ViewerSize): void {
  try { localStorage.setItem(SIZE_KEY, JSON.stringify(size)); } catch { /* memoria non disponibile */ }
}

/** Stampa un'immagine (o un PDF caricato altrove) tramite un iframe nascosto dello stesso sito. */
function printWithHiddenFrame(setup: (frame: HTMLIFrameElement, done: () => void) => void): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  let cleaned = false;
  const done = () => {
    if (cleaned) return;
    cleaned = true;
    setTimeout(() => frame.remove(), 1500);
  };
  document.body.appendChild(frame);
  setup(frame, done);
}

/**
 * Finestra modale ridimensionabile di anteprima di un documento (PDF o immagine) con barra strumenti standard:
 * zoom e rotazione (immagini, incluse HEIC convertite), copia, salva, stampa, ingrandisci/ripristina, originale sul web e chiudi.
 */
export function FilePreview({ name, viewUrl, downloadUrl, originalUrl, heicPreviewUrl, pdf = isPdfName(name), onClose, children }: {
  name: string;
  viewUrl: string;
  downloadUrl: string;
  originalUrl?: string | null;
  /** Endpoint che converte una foto HEIC in JPEG: consente zoom, rotazione, copia e stampa come un'immagine normale. */
  heicPreviewUrl?: string;
  pdf?: boolean;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  const download = useDownload();
  const toast = useToast();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const [size, setSize] = useState<ViewerSize>(() => initialSize());
  const [maximized, setMaximized] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);

  // Stato per le foto HEIC convertite in JPEG sul server
  const [heicSrc, setHeicSrc] = useState('');
  const [heicError, setHeicError] = useState('');

  useEffect(() => {
    if (!heicPreviewUrl) { setHeicSrc(''); setHeicError(''); return; }
    const left = new AbortController();
    let url = '';
    setHeicSrc('');
    setHeicError('');
    api<Response>(heicPreviewUrl, { signal: left.signal })
      .then((r) => r.blob())
      .then((b) => {
        if (left.signal.aborted) return;
        url = URL.createObjectURL(b);
        setHeicSrc(url);
      })
      .catch((e) => { if (!left.signal.aborted) setHeicError((e as Error).message); });
    return () => { left.abort(); if (url) URL.revokeObjectURL(url); };
  }, [heicPreviewUrl]);

  useEffect(() => {
    const onResize = () => setSize((prev) => clampSize(prev));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isImg = !children && !pdf && (isImageName(name) || Boolean(heicPreviewUrl));
  const imgSrc = heicPreviewUrl ? heicSrc : viewUrl;
  const canPrint = !children && (pdf || (isImg && Boolean(imgSrc)));

  const startResize = useCallback((mode: 'right' | 'bottom' | 'corner') => (e: React.PointerEvent<HTMLDivElement>) => {
    if (maximized) return;
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = size.width;
    const startH = size.height;
    setDragging(true);

    const onMove = (ev: PointerEvent) => {
      const next = clampSize({
        width: mode === 'bottom' ? startW : startW + (ev.clientX - startX),
        height: mode === 'right' ? startH : startH + (ev.clientY - startY)
      });
      setSize(next);
    };
    const onUp = (ev: PointerEvent) => {
      target.releasePointerCapture(ev.pointerId);
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      setDragging(false);
      setSize((cur) => { saveSize(cur); return cur; });
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  }, [maximized, size.height, size.width]);

  const handleSave = useCallback(() => {
    if (downloadUrl.startsWith('blob:')) {
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    void download(downloadUrl, name);
  }, [download, downloadUrl, name]);

  const handleCopy = useCallback(async () => {
    if (isImg && imgSrc && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      try {
        const res = await fetch(imgSrc, { credentials: 'include' });
        const blob = await res.blob();
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
        bitmap.close();
        const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (png) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
          toast.success(tr('Immagine copiata negli appunti.'));
          return;
        }
      } catch { /* fallback testuale */ }
    }
    if (viewUrl.startsWith('blob:')) {
      const ok = await copyText(name);
      if (ok) toast.success(tr('Nome del documento copiato.'));
      else toast.error(tr('Impossibile copiare negli appunti.'));
      return;
    }
    const absolute = new URL(viewUrl, window.location.origin).href;
    const ok = await copyText(absolute);
    if (ok) toast.success(tr('Collegamento al documento copiato.'));
    else toast.error(tr('Impossibile copiare negli appunti.'));
  }, [imgSrc, isImg, name, toast, viewUrl]);

  const handlePrint = useCallback(() => {
    if (pdf) {
      try {
        const cw = iframeRef.current?.contentWindow;
        if (cw) { cw.focus(); cw.print(); return; }
      } catch { /* fallback */ }
      printWithHiddenFrame((frame, done) => {
        frame.onload = () => {
          try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } catch { /* stampante non disponibile */ }
          done();
        };
        frame.src = viewUrl;
      });
      return;
    }
    if (isImg && imgSrc) {
      printWithHiddenFrame((frame, done) => {
        const doc = frame.contentDocument;
        if (!doc) { done(); return; }
        doc.open();
        doc.write('<!doctype html><html><head><title></title><style>@page{margin:10mm}body{margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh}img{max-width:100%;max-height:95vh;object-fit:contain}</style></head><body></body></html>');
        doc.close();
        const img = doc.createElement('img');
        img.alt = name;
        img.style.transform = rotation ? `rotate(${rotation}deg)` : '';
        img.onload = () => {
          try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } catch { /* stampante non disponibile */ }
          done();
        };
        img.onerror = done;
        img.src = imgSrc;
        doc.body.appendChild(img);
      });
    }
  }, [imgSrc, isImg, name, pdf, rotation, viewUrl]);

  const boxStyle: React.CSSProperties = maximized
    ? { width: 'calc(100vw - 1rem)', height: 'calc(100dvh - 1rem)' }
    : { width: `${size.width}px`, height: `${size.height}px`, maxWidth: 'calc(100vw - 1rem)', maxHeight: 'calc(100dvh - 1rem)' };

  return (
    <Dialog
      onClose={onClose}
      aria-label={tr('Anteprima {{originalName}}', { originalName: name })}
      style={boxStyle}
      className="relative m-auto p-0 bg-white text-slate-900 rounded-lg shadow-2xl border border-line overflow-hidden backdrop:bg-black/70"
    >
      <div className="h-full w-full flex flex-col min-h-0">
        {/* Barra strumenti */}
        <div
          className="px-3 py-2 border-b border-line bg-head flex flex-wrap items-center justify-between gap-2 shrink-0 select-none"
          onDoubleClick={() => setMaximized((m) => !m)}
        >
          <span className="font-semibold text-sm text-slate-900 truncate min-w-0 flex-1" title={name}>{name}</span>
          <div className="flex flex-wrap items-center gap-1">
            {isImg && (
              <>
                <IconButton
                  label={tr('Riduci zoom')}
                  disabled={!imgSrc || zoom <= 25}
                  onClick={() => setZoom((z) => Math.max(25, z - 25))}
                >
                  <ZoomOut className="w-4 h-4" />
                </IconButton>
                <button
                  type="button"
                  onClick={() => setZoom(100)}
                  title={tr('Adatta alla finestra')}
                  className="px-1.5 py-1 rounded text-xs font-medium tabular-nums text-slate-700 hover:bg-slate-100 cursor-pointer min-w-12"
                >
                  {zoom}%
                </button>
                <IconButton
                  label={tr('Aumenta zoom')}
                  disabled={!imgSrc || zoom >= 400}
                  onClick={() => setZoom((z) => Math.min(400, z + 25))}
                >
                  <ZoomIn className="w-4 h-4" />
                </IconButton>
                <IconButton
                  label={tr('Ruota 90°')}
                  disabled={!imgSrc}
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                >
                  <RotateCw className="w-4 h-4" />
                </IconButton>
                <span className="w-px h-5 bg-line mx-1" aria-hidden="true" />
              </>
            )}
            <Button onClick={() => void handleCopy()} size="xs" icon={<Copy className="w-3.5 h-3.5" aria-hidden="true" />}>
              {tr('Copia')}
            </Button>
            <Button onClick={handleSave} size="xs" icon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}>
              {tr('Salva')}
            </Button>
            {canPrint && (
              <Button onClick={handlePrint} size="xs" icon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}>
                {tr('Stampa')}
              </Button>
            )}
            {originalUrl && (
              <a href={originalUrl} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'xs')}>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Apri originale sul web')}
              </a>
            )}
            <IconButton
              label={maximized ? tr('Ripristina dimensione') : tr('Ingrandisci finestra')}
              onClick={() => setMaximized((m) => !m)}
            >
              {maximized ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </IconButton>
            <Button onClick={onClose} size="xs" icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}>
              {tr('Chiudi')}
            </Button>
          </div>
        </div>

        {/* Contenuto */}
        <div className="relative flex-1 min-h-0 overflow-auto bg-slate-100 p-3 flex items-center justify-center">
          {/* Scudo durante il ridimensionamento: impedisce all'iframe PDF di intercettare il trascinamento */}
          {dragging && <div className="absolute inset-0 z-20" aria-hidden="true" />}
          {children ? children : pdf ? (
            <iframe ref={iframeRef} src={viewUrl} className="w-full h-full bg-white rounded border border-line" title={tr('Anteprima PDF')} />
          ) : heicPreviewUrl && heicError ? (
            <div role="alert" className="text-sm text-slate-600">{heicError}</div>
          ) : heicPreviewUrl && !heicSrc ? (
            <div role="status" className="text-sm text-slate-600">{tr('Preparazione dell\'anteprima…')}</div>
          ) : isImg ? (
            <div className="min-w-full min-h-full flex items-center justify-center">
              <img
                ref={imgRef}
                src={imgSrc}
                alt={name}
                style={{
                  transform: `rotate(${rotation}deg)`,
                  width: zoom === 100 ? 'auto' : `${zoom}%`,
                  maxWidth: zoom === 100 ? '100%' : 'none',
                  maxHeight: zoom === 100 ? '100%' : 'none'
                }}
                className="keep-colors object-contain rounded shadow transition-transform duration-150"
              />
            </div>
          ) : (
            <div className="text-sm text-slate-600">{tr('Anteprima non disponibile per questo formato: usa Salva.')}</div>
          )}
        </div>
      </div>

      {/* Maniglie di ridimensionamento */}
      {!maximized && (
        <>
          <div
            onPointerDown={startResize('right')}
            aria-hidden="true"
            className="absolute top-12 bottom-3 right-0 w-1.5 cursor-ew-resize z-30"
          />
          <div
            onPointerDown={startResize('bottom')}
            aria-hidden="true"
            className="absolute left-3 right-3 bottom-0 h-1.5 cursor-ns-resize z-30"
          />
          <div
            onPointerDown={startResize('corner')}
            title={tr('Trascina per ridimensionare')}
            aria-hidden="true"
            className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize z-30 flex items-end justify-end p-0.5 text-slate-400 hover:text-slate-700"
          >
            <svg viewBox="0 0 10 10" className="w-3 h-3" aria-hidden="true">
              <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </div>
        </>
      )}
    </Dialog>
  );
}
