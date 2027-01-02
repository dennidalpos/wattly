import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Maximize,
  MousePointerClick,
  Move,
  MoveHorizontal,
  RotateCw,
  Save,
  Trash2,
  Type,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import { localDay } from '@shared/local-day';
import { quarter, rotatePointPct, unrotatePointPct, unrotateShiftPct } from '@shared/pdf-rotation';
import { Button, IconButton, useToast } from '../ui';
import type { OcrWordBox } from './ImageView';
import { tr } from '../../i18n';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfAnnotationItem {
  id: string;
  pageIndex: number;
  xPct: number;
  yPct: number;
  wPct?: number;
  hPct?: number;
  text: string;
  kind: 'text' | 'check' | 'date' | 'cover';
  fontSize?: number;
  /** Di quanto era girata la vista quando è stata messa: il PDF la scrive in quel verso */
  rotation?: number;
}

export interface PdfEditsPayload {
  fields: Record<string, string | boolean>;
  annotations: PdfAnnotationItem[];
  flatten?: boolean;
}

interface WidgetMeta {
  id: string;
  fieldName: string;
  fieldType: string; // 'Tx' | 'Btn' | 'Ch'
  checkBox: boolean;
  radioButton: boolean;
  pseudoCheck: boolean;
  readOnly: boolean;
  multiLine: boolean;
  options: Array<{ exportValue: string; displayValue: string }>;
  exportValue: string;
  /** Coordinate relative alla pagina a rotazione 0° (0..1). */
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  initialValue: string | boolean;
}

interface TextItemSpan {
  str: string;
  leftPct: number;
  topPct: number;
  fontSizePx: number;
  widthPct: number;
}

interface PageData {
  index: number;
  /** Dimensioni a scala 1 e rotazione 0°. */
  width: number;
  height: number;
  widgets: WidgetMeta[];
}

type ToolMode = 'select' | 'text' | 'check' | 'date' | 'cover';

const clampZoom = (z: number) => Math.max(25, Math.min(400, Math.round(z)));

const PSEUDO_CHECK_NAME = /^(check|chk|cb_|checkbox|addebito|abitazione|consens)/i;

/** Ruota un rettangolo espresso in frazioni (0..1) quando la pagina viene ruotata di 0/90/180/270 gradi in senso orario. */
function rotateRectPct(r: { xPct: number; yPct: number; wPct: number; hPct: number }, rotation: number) {
  const rot = ((rotation % 360) + 360) % 360;
  if (rot === 90) return { xPct: 1 - r.yPct - r.hPct, yPct: r.xPct, wPct: r.hPct, hPct: r.wPct };
  if (rot === 180) return { xPct: 1 - r.xPct - r.wPct, yPct: 1 - r.yPct - r.hPct, wPct: r.wPct, hPct: r.hPct };
  if (rot === 270) return { xPct: r.yPct, yPct: 1 - r.xPct - r.wPct, wPct: r.hPct, hPct: r.wPct };
  return r;
}

function PdfPageCanvas({
  doc,
  pageInfo,
  zoom,
  rotation,
  editable,
  tool,
  ocrWords,
  fieldValues,
  onFieldChange,
  annotations,
  onAddAnnotation,
  onUpdateAnnotation,
  onRemoveAnnotation,
  registerRef
}: {
  doc: pdfjsLib.PDFDocumentProxy;
  pageInfo: PageData;
  zoom: number;
  rotation: number;
  editable: boolean;
  tool: ToolMode;
  ocrWords?: OcrWordBox[];
  fieldValues: Record<string, string | boolean>;
  onFieldChange: (name: string, val: string | boolean) => void;
  annotations: PdfAnnotationItem[];
  onAddAnnotation: (pageIndex: number, xPct: number, yPct: number) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotationItem>) => void;
  onRemoveAnnotation: (id: string) => void;
  registerRef: (index: number, el: HTMLDivElement | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pageBoxRef = useRef<HTMLDivElement>(null);
  const dragAnnRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeAnnRef = useRef<{ id: string; startX: number; startY: number; origW: number } | null>(null);
  const [textSpans, setTextSpans] = useState<TextItemSpan[]>([]);

  const scale = zoom / 100;
  const sideways = rotation % 180 !== 0;
  const cssW = Math.round((sideways ? pageInfo.height : pageInfo.width) * scale);
  const cssH = Math.round((sideways ? pageInfo.width : pageInfo.height) * scale);

  useEffect(() => {
    let cancelled = false;
    let task: pdfjsLib.RenderTask | null = null;
    doc.getPage(pageInfo.index + 1).then(async (page) => {
      if (cancelled || !canvasRef.current) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: scale * dpr, rotation: (page.rotate + rotation) % 360 });
      const canvas = canvasRef.current;
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      task = page.render({ canvas, viewport });
      await task.promise;
      if (cancelled) return;
      // Estrazione layer testo selezionabile nativo (solo per rotazione 0° / multipli normali)
      const cssVp = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
      const tc = await page.getTextContent().catch(() => null);
      if (cancelled || !tc) return;
      const spans: TextItemSpan[] = [];
      for (const it of tc.items) {
        if (!('str' in it) || !it.str.trim()) continue;
        const tx = pdfjsLib.Util.transform(cssVp.transform, it.transform);
        const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(tx[0]) || 10 * scale;
        const leftPct = tx[4] / Math.max(1, cssVp.width);
        const topPct = (tx[5] - fontHeight * 0.85) / Math.max(1, cssVp.height);
        const widthPct = Math.max(0.004, ((it.width || 0) * scale) / Math.max(1, cssVp.width));
        spans.push({ str: it.str, leftPct, topPct, fontSizePx: Math.max(6, fontHeight), widthPct });
      }
      if (!cancelled) setTextSpans(spans);
    }).catch(() => {});
    return () => {
      cancelled = true;
      try { task?.cancel(); } catch { /* render già terminato */ }
    };
  }, [doc, pageInfo.index, scale, rotation]);

  const handleSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editable || tool === 'select') return;
    if ((e.target as HTMLElement).closest('input, textarea, select, button, [data-ann-box]')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const rawX = Math.max(0, Math.min(0.95, (e.clientX - rect.left) / rect.width));
    const rawY = Math.max(0, Math.min(0.95, (e.clientY - rect.top) / rect.height));
    const pt = unrotatePointPct(rawX, rawY, rotation);
    onAddAnnotation(pageInfo.index, pt.xPct, pt.yPct);
  };

  const pageAnns = annotations.filter((a) => a.pageIndex === pageInfo.index);
  const useOcrOverlay = Boolean(ocrWords && ocrWords.length > 0 && rotation % 360 === 0);

  return (
    <div
      ref={(el) => {
        pageBoxRef.current = el;
        registerRef(pageInfo.index, el);
      }}
      data-pdf-page={pageInfo.index + 1}
      onClick={handleSurfaceClick}
      className={`relative mx-auto bg-white shadow-md border border-slate-200 shrink-0 ${editable && tool !== 'select' ? 'cursor-crosshair' : ''}`}
      style={{ width: cssW, height: cssH }}
    >
      <canvas ref={canvasRef} style={{ width: cssW, height: cssH }} className="block pointer-events-none" />

      {/* Layer testo selezionabile nativo o OCR */}
      {tool === 'select' && (
        <div
          data-text-layer
          className="absolute inset-0 overflow-hidden select-text cursor-text"
          style={{ width: cssW, height: cssH }}
        >
          {useOcrOverlay
            ? ocrWords!.map((w, i) => (
              <span
                key={`ocr-${i}`}
                style={{
                  position: 'absolute',
                  left: `${w.xPct * 100}%`,
                  top: `${w.yPct * 100}%`,
                  width: `${Math.max(0.004, w.wPct) * 100}%`,
                  height: `${Math.max(0.008, w.hPct) * 100}%`,
                  fontSize: `${Math.max(6, w.hPct * cssH * 0.9)}px`,
                  lineHeight: 1
                }}
                className="text-transparent selection:bg-sky-500/35 whitespace-pre overflow-visible"
              >
                {`${w.text} `}
              </span>
            ))
            : textSpans.map((sp, i) => (
              <span
                key={i}
                style={{
                  position: 'absolute',
                  left: `${sp.leftPct * 100}%`,
                  top: `${sp.topPct * 100}%`,
                  fontSize: `${sp.fontSizePx}px`,
                  lineHeight: 1,
                  minWidth: `${sp.widthPct * 100}%`
                }}
                className="text-transparent selection:bg-sky-500/30 whitespace-pre origin-top-left"
              >
                {sp.str}
              </span>
            ))}
        </div>
      )}

      {editable && pageInfo.widgets.map((w) => {
        if (w.readOnly || !w.fieldName) return null;
        const val = fieldValues[w.fieldName] ?? w.initialValue;
        const r = rotateRectPct(w, rotation);
        const style: React.CSSProperties = {
          position: 'absolute',
          left: `${r.xPct * 100}%`,
          top: `${r.yPct * 100}%`,
          width: `${r.wPct * 100}%`,
          height: `${r.hPct * 100}%`,
          zIndex: 5
        };
        if ((w.fieldType === 'Btn' && w.checkBox) || w.pseudoCheck) {
          const isChecked = val === true || val === 'X' || val === 'x' || val === 'Yes' || val === 'On' || val === 'true' || val === '1';
          return (
            <input
              key={w.id}
              type="checkbox"
              aria-label={w.fieldName}
              checked={isChecked}
              onChange={(e) => onFieldChange(w.fieldName, w.pseudoCheck ? (e.target.checked ? 'X' : '') : e.target.checked)}
              style={style}
              className="m-0 cursor-pointer accent-brand opacity-85 hover:opacity-100"
            />
          );
        }
        if (w.fieldType === 'Btn' && w.radioButton) {
          return (
            <input
              key={w.id}
              type="radio"
              name={`pdf-radio-${w.fieldName}`}
              aria-label={`${w.fieldName} ${w.exportValue}`}
              checked={String(val) === w.exportValue}
              onChange={() => onFieldChange(w.fieldName, w.exportValue)}
              style={style}
              className="m-0 cursor-pointer accent-brand opacity-85"
            />
          );
        }
        if (w.fieldType === 'Ch' && w.options.length > 0) {
          return (
            <select
              key={w.id}
              aria-label={w.fieldName}
              value={String(val ?? '')}
              onChange={(e) => onFieldChange(w.fieldName, e.target.value)}
              style={{ ...style, fontSize: Math.max(8, Math.round(10 * scale)) }}
              className="bg-sky-50/75 border border-sky-400/60 px-0.5 leading-tight text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand"
            >
              <option value="" />
              {w.options.map((opt) => (
                <option key={opt.exportValue} value={opt.exportValue}>{opt.displayValue || opt.exportValue}</option>
              ))}
            </select>
          );
        }
        if (w.fieldType === 'Tx') {
          if (w.multiLine) {
            return (
              <textarea
                key={w.id}
                aria-label={w.fieldName}
                value={String(val ?? '')}
                onChange={(e) => onFieldChange(w.fieldName, e.target.value)}
                style={{ ...style, fontSize: Math.max(8, Math.round(10 * scale)) }}
                className="resize-none bg-sky-50/70 border border-sky-400/50 px-1 py-0.5 leading-tight text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand"
              />
            );
          }
          return (
            <input
              key={w.id}
              type="text"
              aria-label={w.fieldName}
              value={String(val ?? '')}
              onChange={(e) => onFieldChange(w.fieldName, e.target.value)}
              style={{ ...style, fontSize: Math.max(8, Math.round(10 * scale)) }}
              className="bg-sky-50/70 border border-sky-400/50 px-0.5 leading-none text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand"
            />
          );
        }
        return null;
      })}

      {pageAnns.map((ann) => {
        const pt = rotatePointPct(ann.xPct, ann.yPct, rotation);
        const fontSize = ann.fontSize || (ann.kind === 'check' ? 14 : 10);
        const isCover = ann.kind === 'cover';
        // Misure e testo stanno nel verso in cui era la vista quando è stata messa: se ora è un altro il riquadro gira con la pagina
        const turn = quarter(rotation - (ann.rotation || 0));
        const [viewW, viewH] = turn % 180 === 0 ? [cssW, cssH] : [cssH, cssW];
        const coverW = Math.max(50, Math.round((ann.wPct || 0.22) * viewW));
        const coverH = Math.max(Math.round((fontSize + 8) * scale), Math.round((ann.hPct || 0.028) * viewH));

        return (
          <div
            key={ann.id}
            data-ann-box
            style={{
              position: 'absolute',
              left: `${pt.xPct * 100}%`,
              top: `${pt.yPct * 100}%`,
              fontSize: Math.max(9, Math.round(fontSize * scale)),
              ...(isCover ? { width: coverW, minHeight: coverH } : {}),
              ...(turn ? { transform: `rotate(${turn}deg)`, transformOrigin: '0 0' } : {}),
              zIndex: 12
            }}
            className={`group flex items-center gap-0.5 rounded px-1 py-0.5 shadow-sm ${
              isCover ? 'bg-white border-2 border-brand' : 'bg-amber-50/95 border border-amber-400'
            }`}
          >
            <button
              type="button"
              title={tr('Trascina per spostare')}
              aria-label={tr('Sposta annotazione')}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                dragAnnRef.current = { id: ann.id, startX: e.clientX, startY: e.clientY, origX: ann.xPct, origY: ann.yPct };
              }}
              onPointerMove={(e) => {
                const d = dragAnnRef.current;
                const box = pageBoxRef.current;
                if (!d || d.id !== ann.id || !box) return;
                const dx = (e.clientX - d.startX) / Math.max(1, box.clientWidth);
                const dy = (e.clientY - d.startY) / Math.max(1, box.clientHeight);
                const delta = unrotateShiftPct(dx, dy, rotation);
                onUpdateAnnotation(ann.id, {
                  xPct: Math.max(0, Math.min(0.95, d.origX + delta.xPct)),
                  yPct: Math.max(0, Math.min(0.95, d.origY + delta.yPct))
                });
              }}
              onPointerUp={() => { dragAnnRef.current = null; }}
              onLostPointerCapture={() => { dragAnnRef.current = null; }}
              className="cursor-move text-slate-400 hover:text-slate-800 p-0.5 shrink-0"
            >
              <Move className="w-3 h-3" aria-hidden="true" />
            </button>
            {ann.kind === 'check' ? (
              <span className="font-bold text-slate-900 px-0.5 select-none">✓</span>
            ) : (
              <input
                type="text"
                autoFocus={!ann.text}
                value={ann.text}
                onChange={(e) => onUpdateAnnotation(ann.id, { text: e.target.value })}
                placeholder={isCover ? tr('Testo sostitutivo…') : tr('Scrivi…')}
                style={isCover ? { width: '100%' } : { width: Math.max(60, Math.min(240, (ann.text.length + 3) * 7.5 * scale)) }}
                className="bg-transparent text-slate-900 focus:outline-none leading-tight min-w-0 flex-1"
              />
            )}
            <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                title={tr('Riduci testo')}
                aria-label={tr('Riduci dimensione testo')}
                onClick={() => onUpdateAnnotation(ann.id, { fontSize: Math.max(6, fontSize - 1) })}
                className="text-[10px] px-0.5 rounded hover:bg-slate-200 text-slate-700 cursor-pointer"
              >
                A-
              </button>
              <button
                type="button"
                title={tr('Ingrandisci testo')}
                aria-label={tr('Aumenta dimensione testo')}
                onClick={() => onUpdateAnnotation(ann.id, { fontSize: Math.min(28, fontSize + 1) })}
                className="text-[10px] px-0.5 rounded hover:bg-slate-200 text-slate-700 cursor-pointer"
              >
                A+
              </button>
            </div>
            <button
              type="button"
              onClick={() => onRemoveAnnotation(ann.id)}
              aria-label={tr('Rimuovi annotazione')}
              className="text-rose-600 hover:text-rose-800 cursor-pointer p-0.5 shrink-0"
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
            </button>
            {isCover && (
              <div
                title={tr('Trascina per allargare')}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  resizeAnnRef.current = { id: ann.id, startX: e.clientX, startY: e.clientY, origW: ann.wPct || 0.22 };
                }}
                onPointerMove={(e) => {
                  const r = resizeAnnRef.current;
                  const box = pageBoxRef.current;
                  if (!r || r.id !== ann.id || !box) return;
                  // Si allarga lungo il riquadro, che può essere girato rispetto alla vista
                  const [dx, dy] = [e.clientX - r.startX, e.clientY - r.startY];
                  const along = turn === 90 ? dy : turn === 180 ? -dx : turn === 270 ? -dy : dx;
                  const left = rotatePointPct(ann.xPct, ann.yPct, ann.rotation || 0).xPct;
                  onUpdateAnnotation(ann.id, { wPct: Math.max(0.06, Math.min(0.95 - left, r.origW + along / Math.max(1, turn % 180 === 0 ? box.clientWidth : box.clientHeight))) });
                }}
                onPointerUp={() => { resizeAnnRef.current = null; }}
                onLostPointerCapture={() => { resizeAnnRef.current = null; }}
                className="w-2 h-full cursor-ew-resize absolute -right-1 top-0"
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Visualizzatore PDF nativo basato su `pdfjs-dist` (worker locale offline):
 * - rotella normale scorre sempre le pagine; Ctrl+rotella fa zoom centrato sul cursore;
 * - layer testo selezionabile nativo (`getTextContent`) + overlay OCR opzionale per scansioni;
 * - modifica diretta dei campi AcroForm nativi (incluse pseudo-checkbox di ENGIE) e dei campi overlay;
 * - annotazioni libere trascinabili e ridimensionabili: Testo, Spunta, Data e «Copri e riscrivi» (fondo bianco opaco).
 */
export function PdfInteractiveViewer({
  src,
  editable = false,
  allowCopySave = false,
  allowDownloadEdits = false,
  ocrPageWords,
  onPageChange,
  onDirtyChange,
  onSaveEdits,
  className = ''
}: {
  src: string;
  editable?: boolean;
  allowCopySave?: boolean;
  allowDownloadEdits?: boolean;
  ocrPageWords?: { page: number; words: OcrWordBox[] } | null;
  onPageChange?: (page: number) => void;
  /** Ci sono modifiche non salvate, o non più. */
  onDirtyChange?: (dirty: boolean) => void;
  onSaveEdits?: (edits: PdfEditsPayload, mode: 'overwrite' | 'copy' | 'download') => Promise<void>;
  className?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const panRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const zoomAnchor = useRef<{ relX: number; relY: number; clientX: number; clientY: number; ratio: number } | null>(null);
  const [panning, setPanning] = useState(false);

  const [doc, setDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageData[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [zoom, setZoom] = useState(110);
  const [rotation, setRotation] = useState(0);
  const [tool, setTool] = useState<ToolMode>('select');
  const [fieldValues, setFieldValues] = useState<Record<string, string | boolean>>({});
  const [annotations, setAnnotations] = useState<PdfAnnotationItem[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  const registerRef = useCallback((index: number, el: HTMLDivElement | null) => {
    pageRefs.current[index] = el;
  }, []);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false); // tolto il PDF, le sue modifiche non contano più
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    onPageChange?.(currentPage);
  }, [currentPage, onPageChange]);

  useEffect(() => {
    let active = true;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    setLoading(true);
    setError('');
    setDoc(null);
    setPages([]);
    pageRefs.current = [];
    setCurrentPage(1);
    setPageInput('1');
    setRotation(0);
    setFieldValues({});
    setAnnotations([]);
    setDirty(false);

    fetch(src, { credentials: src.startsWith('blob:') ? 'omit' : 'include' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then(async (buf) => {
        const task = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
        const pdf = await task.promise;
        if (!active) { await task.destroy(); return; }
        loadedDoc = pdf;
        const pageList: PageData[] = [];
        const initFields: Record<string, string | boolean> = {};
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const vp = page.getViewport({ scale: 1 });
          const anns = await page.getAnnotations({ intent: 'display' }).catch(() => []);
          const widgets: WidgetMeta[] = [];
          for (const a of anns as Array<Record<string, any>>) {
            if (a.subtype !== 'Widget' || !a.rect) continue;
            const [rx1, ry1, rx2, ry2] = a.rect as number[];
            const [vx1, vy1] = vp.convertToViewportPoint(rx1, ry1);
            const [vx2, vy2] = vp.convertToViewportPoint(rx2, ry2);
            const x1 = Math.min(vx1, vx2);
            const x2 = Math.max(vx1, vx2);
            const y1 = Math.min(vy1, vy2);
            const y2 = Math.max(vy1, vy2);
            const wPt = x2 - x1;
            const hPt = y2 - y1;
            const fieldName = String(a.fieldName || '');
            const fieldType = String(a.fieldType || '');
            const pseudoCheck = fieldType === 'Tx' && !a.multiLine && wPt <= 22 && hPt <= 22 && PSEUDO_CHECK_NAME.test(fieldName);
            let initVal: string | boolean = '';
            if (a.checkBox) {
              initVal = Boolean(a.fieldValue && a.fieldValue !== 'Off');
            } else if (a.fieldValue != null) {
              initVal = Array.isArray(a.fieldValue) ? String(a.fieldValue[0] ?? '') : String(a.fieldValue);
            }
            if (fieldName && initFields[fieldName] === undefined) initFields[fieldName] = initVal;
            widgets.push({
              id: String(a.id || `${i}-${widgets.length}`),
              fieldName,
              fieldType,
              checkBox: Boolean(a.checkBox),
              radioButton: Boolean(a.radioButton),
              pseudoCheck,
              readOnly: Boolean(a.readOnly),
              multiLine: Boolean(a.multiLine),
              options: Array.isArray(a.options) ? a.options : [],
              exportValue: String(a.exportValue || a.buttonValue || 'Yes'),
              xPct: x1 / vp.width,
              yPct: y1 / vp.height,
              wPct: Math.max(0.012, wPt / vp.width),
              hPct: Math.max(0.012, hPt / vp.height),
              initialValue: initVal
            });
          }
          pageList.push({ index: i - 1, width: vp.width, height: vp.height, widgets });
        }
        if (!active) { await task.destroy(); return; }
        setDoc(pdf);
        setPages(pageList);
        setFieldValues(initFields);
        const room = scrollRef.current?.clientWidth || 0;
        if (room > 100 && pageList[0]?.width) {
          const fit = Math.floor(((room - 40) / pageList[0].width) * 100);
          setZoom(clampZoom(Math.min(130, fit)));
        }
      })
      .catch((e) => {
        if (active) setError(tr('Impossibile aprire il PDF: {{message}}', { message: (e as Error).message }));
      })
      .finally(() => { if (active) setLoading(false); });

    return () => {
      active = false;
      if (loadedDoc) void loadedDoc.loadingTask.destroy();
    };
  }, [src]);

  // Compensa lo scroll dopo uno zoom con Ctrl+rotella per restare centrati sul cursore
  useEffect(() => {
    const el = scrollRef.current;
    const anchor = zoomAnchor.current;
    if (!el || !anchor) return;
    zoomAnchor.current = null;
    const rect = el.getBoundingClientRect();
    const cursorX = anchor.clientX - rect.left;
    const cursorY = anchor.clientY - rect.top;
    el.scrollLeft = Math.max(0, anchor.relX * anchor.ratio - cursorX);
    el.scrollTop = Math.max(0, anchor.relY * anchor.ratio - cursorY);
  }, [zoom]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 12 : -12;
      setZoom((prev) => {
        const next = clampZoom(prev + delta);
        if (next !== prev) {
          const rect = el.getBoundingClientRect();
          zoomAnchor.current = {
            relX: el.scrollLeft + (e.clientX - rect.left),
            relY: el.scrollTop + (e.clientY - rect.top),
            clientX: e.clientX,
            clientY: e.clientY,
            ratio: next / prev
          };
        }
        return next;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || pages.length === 0) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const mid = el.scrollTop + el.clientHeight * 0.35;
        let activeIdx = 0;
        for (let i = 0; i < pageRefs.current.length; i++) {
          const p = pageRefs.current[i];
          if (!p) continue;
          if (p.offsetTop <= mid) activeIdx = i;
          else break;
        }
        setCurrentPage(activeIdx + 1);
        setPageInput(String(activeIdx + 1));
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => { el.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf); };
  }, [pages.length]);

  const goToPage = useCallback((target: number) => {
    if (pages.length === 0) return;
    const clamped = Math.max(1, Math.min(pages.length, Math.round(target)));
    setCurrentPage(clamped);
    setPageInput(String(clamped));
    const el = pageRefs.current[clamped - 1];
    if (el && scrollRef.current) {
      scrollRef.current.scrollTo({ top: Math.max(0, el.offsetTop - 16), behavior: 'smooth' });
    }
  }, [pages.length]);

  const fitWidth = useCallback(() => {
    const room = scrollRef.current?.clientWidth || 0;
    const p = pages[currentPage - 1] ?? pages[0];
    if (!room || !p) return;
    const w = rotation % 180 !== 0 ? p.height : p.width;
    if (w) setZoom(clampZoom(((room - 40) / w) * 100));
  }, [pages, currentPage, rotation]);

  const fitPage = useCallback(() => {
    const el = scrollRef.current;
    const p = pages[currentPage - 1] ?? pages[0];
    if (!el || !p) return;
    const sideways = rotation % 180 !== 0;
    const w = sideways ? p.height : p.width;
    const h = sideways ? p.width : p.height;
    if (w && h) {
      const z = Math.min(((el.clientWidth - 40) / w) * 100, ((el.clientHeight - 36) / h) * 100);
      setZoom(clampZoom(z));
    }
  }, [pages, currentPage, rotation]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable]')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom((z) => clampZoom(z + 15)); }
      else if (e.key === '-') { e.preventDefault(); setZoom((z) => clampZoom(z - 15)); }
      else if (e.key === '0') { e.preventDefault(); fitWidth(); }
      else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); setRotation((r) => (r + 90) % 360); }
      else if (e.key === 'PageDown' && pages.length > 1) { e.preventDefault(); goToPage(currentPage + 1); }
      else if (e.key === 'PageUp' && pages.length > 1) { e.preventDefault(); goToPage(currentPage - 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fitWidth, goToPage, currentPage, pages.length]);

  const handleFieldChange = (name: string, val: string | boolean) => {
    setFieldValues((prev) => ({ ...prev, [name]: val }));
    setDirty(true);
  };

  const handleAddAnnotation = (pageIndex: number, xPct: number, yPct: number) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const kind = tool === 'select' ? 'text' : tool;
    const text = kind === 'date' ? localDay().split('-').reverse().join('/') : kind === 'check' ? 'X' : '';
    setAnnotations((prev) => [
      ...prev,
      {
        id,
        pageIndex,
        xPct,
        yPct,
        ...(rotation ? { rotation } : {}),
        ...(kind === 'cover' ? { wPct: 0.22, hPct: 0.028 } : {}),
        text,
        kind,
        fontSize: kind === 'check' ? 14 : 10
      }
    ]);
    setDirty(true);
    if (kind === 'text' || kind === 'cover') setTool('select');
  };

  const handleUpdateAnnotation = (id: string, patch: Partial<PdfAnnotationItem>) => {
    setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
    setDirty(true);
  };

  const handleRemoveAnnotation = (id: string) => {
    setAnnotations((prev) => prev.filter((a) => a.id !== id));
    setDirty(true);
  };

  const save = async (mode: 'overwrite' | 'copy' | 'download') => {
    if (!onSaveEdits) return;
    setSaving(true);
    try {
      await onSaveEdits({ fields: fieldValues, annotations }, mode);
      if (mode !== 'download') setDirty(false);
    } catch (e) {
      toast.error(tr('PDF non salvato: {{message}}', { message: (e as Error).message }));
    } finally {
      setSaving(false);
    }
  };

  const canPan = tool === 'select' && Boolean(scrollRef.current && (scrollRef.current.scrollWidth > scrollRef.current.clientWidth + 2));

  return (
    <div data-pdf-src={src} className={`flex flex-col flex-1 min-w-0 min-h-0 bg-slate-200 ${className}`}>
      <div className="px-2.5 py-1.5 bg-white border-b border-line flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex flex-wrap items-center gap-1">
          <IconButton label={tr('Riduci zoom')} disabled={zoom <= 25} onClick={() => setZoom((z) => clampZoom(z - 15))}><ZoomOut className="w-4 h-4" /></IconButton>
          <button
            type="button"
            onClick={() => setZoom(100)}
            title={tr('Zoom 100% (Ctrl+rotella per zoom, rotella per scorrere)')}
            className="px-1.5 py-1 rounded text-xs font-medium tabular-nums text-slate-700 hover:bg-slate-100 cursor-pointer min-w-12 focus-ring"
          >
            {zoom}%
          </button>
          <IconButton label={tr('Aumenta zoom')} disabled={zoom >= 400} onClick={() => setZoom((z) => clampZoom(z + 15))}><ZoomIn className="w-4 h-4" /></IconButton>
          <IconButton label={tr('Adatta alla larghezza')} title={tr('Adatta alla larghezza (0)')} onClick={fitWidth}><MoveHorizontal className="w-4 h-4" /></IconButton>
          <IconButton label={tr('Adatta alla pagina')} title={tr('Adatta alla pagina')} onClick={fitPage}><Maximize className="w-3.5 h-3.5" /></IconButton>
          <IconButton label={tr('Ruota 90°')} title={tr('Ruota 90° (R)')} onClick={() => setRotation((r) => (r + 90) % 360)}><RotateCw className="w-4 h-4" /></IconButton>

          {pages.length > 0 && (
            <>
              <span className="w-px h-5 bg-line mx-1" aria-hidden="true" />
              <IconButton label={tr('Pagina precedente')} disabled={currentPage <= 1} onClick={() => goToPage(currentPage - 1)}><ChevronLeft className="w-4 h-4" /></IconButton>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const n = Number(pageInput);
                  if (Number.isFinite(n)) goToPage(n);
                  else setPageInput(String(currentPage));
                }}
                className="inline-flex items-center gap-1"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label={tr('Numero pagina')}
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={() => {
                    const n = Number(pageInput);
                    if (Number.isFinite(n) && n >= 1 && n <= pages.length) goToPage(n);
                    else setPageInput(String(currentPage));
                  }}
                  className="w-9 px-1 py-0.5 text-center rounded border border-field text-xs tabular-nums text-slate-900 bg-white focus-ring"
                />
                <span className="text-muted tabular-nums">/ {pages.length}</span>
              </form>
              <IconButton label={tr('Pagina successiva')} disabled={currentPage >= pages.length} onClick={() => goToPage(currentPage + 1)}><ChevronRight className="w-4 h-4" /></IconButton>
            </>
          )}
          <span className="ml-1.5 text-[11px] text-muted max-xl:hidden">{tr('Ctrl+rotella: zoom')}</span>
        </div>

        {editable && (
          <div className="flex flex-wrap items-center gap-1">
            <Button size="xs" variant={tool === 'select' ? 'primary' : 'secondary'} onClick={() => setTool('select')} icon={<MousePointerClick className="w-3.5 h-3.5" />}>{tr('Campi')}</Button>
            <Button size="xs" variant={tool === 'text' ? 'primary' : 'secondary'} onClick={() => setTool('text')} icon={<Type className="w-3.5 h-3.5" />}>{tr('Testo')}</Button>
            <Button size="xs" variant={tool === 'cover' ? 'primary' : 'secondary'} onClick={() => setTool('cover')} title={tr('Copre un testo già stampato con sfondo bianco e riscrive sopra')} icon={<Eraser className="w-3.5 h-3.5" />}>{tr('Copri e riscrivi')}</Button>
            <Button size="xs" variant={tool === 'check' ? 'primary' : 'secondary'} onClick={() => setTool('check')} icon={<Check className="w-3.5 h-3.5" />}>{tr('Spunta')}</Button>
            <Button size="xs" variant={tool === 'date' ? 'primary' : 'secondary'} onClick={() => setTool('date')} icon={<Calendar className="w-3.5 h-3.5" />}>{tr('Data')}</Button>
            {onSaveEdits && (
              <>
                <span className="w-px h-5 bg-line mx-1" aria-hidden="true" />
                {allowDownloadEdits && (
                  <Button size="xs" variant="secondary" loading={saving} disabled={!dirty} onClick={() => void save('download')} icon={<Download className="w-3.5 h-3.5" />}>
                    {tr('Scarica modificato')}
                  </Button>
                )}
                {allowCopySave && (
                  <Button size="xs" variant="secondary" loading={saving} disabled={!dirty} onClick={() => void save('copy')}>
                    {tr('Salva come copia')}
                  </Button>
                )}
                <Button size="xs" variant="primary" loading={saving} disabled={!dirty} onClick={() => void save('overwrite')} icon={<Save className="w-3.5 h-3.5" />}>
                  {dirty ? tr('Salva modifiche*') : tr('Salva nel gestionale')}
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      {editable && tool !== 'select' && (
        <div className="px-3 py-1 bg-amber-50 border-b border-amber-200 text-[11px] text-amber-900 shrink-0">
          {tool === 'text' ? tr('Clicca sulla pagina del PDF per inserire un testo libero.')
            : tool === 'cover' ? tr('Clicca sopra il testo da sostituire: si crea un riquadro bianco opaco trascinabile e ridimensionabile.')
              : tool === 'check' ? tr('Clicca sulla pagina del PDF per inserire una spunta ✓.')
                : tr('Clicca sulla pagina del PDF per inserire la data di oggi.')}
        </div>
      )}

      <div
        ref={scrollRef}
        onPointerDown={(e) => {
          if (e.button !== 0 || tool !== 'select') return;
          if ((e.target as HTMLElement).closest('input, textarea, select, button, [data-ann-box], [data-text-layer]')) return;
          const el = scrollRef.current;
          if (!el || el.scrollWidth <= el.clientWidth + 2) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          panRef.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
          setPanning(true);
        }}
        onPointerMove={(e) => {
          if (!panRef.current || !scrollRef.current) return;
          scrollRef.current.scrollLeft = panRef.current.left - (e.clientX - panRef.current.x);
          scrollRef.current.scrollTop = panRef.current.top - (e.clientY - panRef.current.y);
        }}
        onPointerUp={() => { panRef.current = null; setPanning(false); }}
        onLostPointerCapture={() => { panRef.current = null; setPanning(false); }}
        className={`relative flex-1 min-h-0 overflow-auto p-4 space-y-4 ${canPan ? (panning ? 'cursor-grabbing select-none' : 'cursor-grab') : ''}`}
      >
        {loading && <div role="status" className="text-center text-sm text-slate-600 py-8">{tr('Caricamento PDF…')}</div>}
        {error && <div role="alert" className="text-center text-sm text-rose-700 py-8">{error}</div>}
        {doc && pages.map((p) => (
          <PdfPageCanvas
            key={p.index}
            doc={doc}
            pageInfo={p}
            zoom={zoom}
            rotation={rotation}
            editable={editable}
            tool={tool}
            ocrWords={ocrPageWords && ocrPageWords.page === p.index + 1 ? ocrPageWords.words : undefined}
            fieldValues={fieldValues}
            onFieldChange={handleFieldChange}
            annotations={annotations}
            onAddAnnotation={handleAddAnnotation}
            onUpdateAnnotation={handleUpdateAnnotation}
            onRemoveAnnotation={handleRemoveAnnotation}
            registerRef={registerRef}
          />
        ))}
      </div>
    </div>
  );
}
