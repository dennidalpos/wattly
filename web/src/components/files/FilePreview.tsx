import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Copy, Download, ExternalLink, Maximize2, Minimize2, Printer, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { isWebAddress } from '@shared/validators';
import { api, saveAs } from '../../api/client';
import { copyText } from '../../lib/clipboard';
import { tr } from '../../i18n';
import { Button, buttonClass, Dialog, IconButton, useToast } from '../ui';
import { ImageView } from './ImageView';
import { PdfInteractiveViewer, type PdfEditsPayload } from './PdfInteractiveViewer';
import { useDownload } from './useDownload';

export const isPdfName = (name: string) => /\.pdf$/i.test(name);
export const isImageName = (name: string) => /\.(jpe?g|png|webp|bmp)$/i.test(name);
/** Formati che il browser apre da solo; gli altri (Excel, Word…) si scaricano. */
export const canPreview = (name: string) => isPdfName(name) || isImageName(name);

const SIZE_KEY = 'wattly.docViewerSize';
interface ViewerSize { width: number; height: number }
const DEFAULT_SIZE: ViewerSize = { width: 1100, height: 820 };
const MIN_SIZE: ViewerSize = { width: 460, height: 360 };
/** Spazio lasciato attorno alla finestra: 1rem, come nello stile. */
const MARGIN = 16;
/** Pixel per ogni pressione di una freccia. */
const KEY_STEP = 40;

/** Dentro lo schermo di adesso, che su un telefono è più piccolo del minimo. */
function clampSize({ width, height }: ViewerSize): ViewerSize {
  const fit = (v: number, min: number, room: number) => Math.round(Math.min(room - MARGIN, Math.max(min, v)));
  return { width: fit(width, MIN_SIZE.width, window.innerWidth), height: fit(height, MIN_SIZE.height, window.innerHeight) };
}

/** Misura scelta l'ultima volta in questo browser: su uno schermo più piccolo la limita lo stile, senza dimenticarla. */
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

/** L'immagine com'è sullo schermo, girata compresa: si copia e si stampa questa. */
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

/** Stampa solo l'immagine, da un riquadro nascosto che resta finché la stampa non è finita. */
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

/** Foto HEIC: i browser non la disegnano, il server ne prepara una copia JPEG (qualche secondo) o spiega perché non può. */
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

/**
 * Finestra di anteprima di un documento (PDF o immagine), che si allarga e si stringe: zoom e rotazione per le immagini, copia, salva,
 * stampa, ingrandisci, originale sul web e chiudi. Un PDF ha lo zoom e le pagine del visualizzatore del browser.
 */
export function FilePreview({ name, viewUrl, downloadUrl, originalUrl, heicPreviewUrl, pdf = isPdfName(name), editable = false, allowCopySave = false, onSaveEdits, onClose }: {
  name: string;
  viewUrl: string;
  downloadUrl: string;
  originalUrl?: string | null;
  /** Indirizzo della copia JPEG di una foto HEIC: da lì è un'immagine come le altre. */
  heicPreviewUrl?: string;
  pdf?: boolean;
  editable?: boolean;
  allowCopySave?: boolean;
  onSaveEdits?: (edits: PdfEditsPayload, mode: 'overwrite' | 'copy') => Promise<void>;
  onClose: () => void;
}) {
  const download = useDownload();
  const toast = useToast();
  const image = useRef<HTMLImageElement>(null);
  const [size, setSize] = useState(savedSize);
  const [maximized, setMaximized] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [imageState, setImageState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const heic = useConverted(heicPreviewUrl);

  /** Trascinamento in corso: da dove è partito e la misura raggiunta. */
  const drag = useRef<{ x: number; y: number; from: ViewerSize; edge: 'right' | 'bottom' | 'corner'; now: ViewerSize } | null>(null);
  const [dragging, setDragging] = useState(false);

  const isImage = !pdf && (isImageName(name) || Boolean(heicPreviewUrl));
  const imageSrc = heicPreviewUrl ? heic.src : viewUrl;
  const imageReady = isImage && imageState === 'ready';
  /** Un documento preparato al momento sta solo in questa pagina: non ha un indirizzo da copiare. */
  const hasLink = !viewUrl.startsWith('blob:');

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
      // La finestra resta al centro: cresce da tutti e due i lati, quindi il doppio, perché il bordo segua il puntatore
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

  const save = () => { if (hasLink) void download(downloadUrl, name); else saveAs(downloadUrl, name); };

  const copy = async () => {
    // Le immagini si copiano solo su HTTPS o localhost: altrove, e per un PDF, si copia il collegamento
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

  const toggleMaximized = () => setMaximized((m) => !m);
  const message = (role: 'alert' | 'status', text: string) => <div role={role} className="m-auto p-3 text-sm text-slate-600">{text}</div>;

  return (
    <Dialog
      onClose={onClose}
      aria-label={tr('Anteprima {{originalName}}', { originalName: name })}
      style={maximized ? { width: '100vw', height: '100dvh' } : size}
      className="m-auto p-0 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-1rem)] bg-white text-slate-900 rounded-lg shadow-2xl border border-line overflow-hidden backdrop:bg-black/70"
    >
      <div className="h-full w-full flex flex-col min-h-0">
        <div
          className="px-3 py-2 border-b border-line bg-head flex flex-wrap items-center justify-between gap-2 shrink-0"
          // Come la barra del titolo di Windows, ma due clic veloci su un pulsante sono di quel pulsante
          onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('button, a')) toggleMaximized(); }}
        >
          <span className="font-semibold text-sm text-slate-900 truncate min-w-0 flex-1 basis-40 select-none" title={name}>{name}</span>
          <div className="flex flex-wrap items-center gap-1">
            {isImage && (
              <>
                <IconButton label={tr('Riduci zoom')} disabled={!imageReady || zoom <= 25} onClick={() => setZoom((z) => Math.max(25, z - 25))}><ZoomOut className="w-4 h-4" /></IconButton>
                <button
                  type="button"
                  onClick={() => setZoom(100)}
                  title={tr('Adatta alla finestra')}
                  className="px-1.5 py-1 rounded text-xs font-medium tabular-nums text-slate-700 hover:bg-slate-100 cursor-pointer min-w-12 focus-ring"
                >
                  {zoom}%
                </button>
                <IconButton label={tr('Aumenta zoom')} disabled={!imageReady || zoom >= 400} onClick={() => setZoom((z) => Math.min(400, z + 25))}><ZoomIn className="w-4 h-4" /></IconButton>
                <IconButton label={tr('Ruota 90°')} disabled={!imageReady} onClick={() => setRotation((r) => (r + 90) % 360)}><RotateCw className="w-4 h-4" /></IconButton>
                <span className="w-px h-5 bg-line mx-1" aria-hidden="true" />
              </>
            )}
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

        <div className="relative flex-1 min-h-0 flex bg-slate-100">
          {pdf ? <PdfInteractiveViewer src={viewUrl} editable={editable} allowCopySave={allowCopySave} onSaveEdits={onSaveEdits} />
            : heic.error ? message('alert', heic.error)
              : imageState === 'failed' ? message('alert', tr('Il documento non si può mostrare: usa Salva.'))
                : isImage && !imageSrc ? message('status', tr('Preparazione dell\'anteprima…'))
                  : isImage ? <ImageView ref={image} src={imageSrc} name={name} zoom={zoom} rotation={rotation} onZoomChange={setZoom} onState={setImageState} />
                    : message('status', tr('Anteprima non disponibile per questo formato: usa Salva.'))}
          {/* Durante il trascinamento copre il PDF, che altrimenti si prende il puntatore */}
          {dragging && <div className="absolute inset-0 z-20" aria-hidden="true" />}
        </div>
      </div>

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
