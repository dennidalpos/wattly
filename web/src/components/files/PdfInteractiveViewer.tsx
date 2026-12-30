import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Calendar, Check, MousePointerClick, Save, Trash2, Type, ZoomIn, ZoomOut } from 'lucide-react';
import { localDay } from '@shared/local-day';
import { Button, IconButton } from '../ui';
import { tr } from '../../i18n';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfAnnotationItem {
  id: string;
  pageIndex: number;
  xPct: number;
  yPct: number;
  text: string;
  kind: 'text' | 'check' | 'date';
  fontSize?: number;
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
  readOnly: boolean;
  multiLine: boolean;
  options: Array<{ exportValue: string; displayValue: string }>;
  exportValue: string;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  initialValue: string | boolean;
}

interface PageData {
  index: number;
  width: number; // px a scala 1
  height: number;
  widgets: WidgetMeta[];
}

type ToolMode = 'select' | 'text' | 'check' | 'date';

const clampZoom = (z: number) => Math.max(25, Math.min(400, Math.round(z)));

function PdfPageCanvas({
  doc,
  pageInfo,
  zoom,
  editable,
  tool,
  fieldValues,
  onFieldChange,
  annotations,
  onAddAnnotation,
  onUpdateAnnotation,
  onRemoveAnnotation
}: {
  doc: pdfjsLib.PDFDocumentProxy;
  pageInfo: PageData;
  zoom: number;
  editable: boolean;
  tool: ToolMode;
  fieldValues: Record<string, string | boolean>;
  onFieldChange: (name: string, val: string | boolean) => void;
  annotations: PdfAnnotationItem[];
  onAddAnnotation: (pageIndex: number, xPct: number, yPct: number) => void;
  onUpdateAnnotation: (id: string, text: string) => void;
  onRemoveAnnotation: (id: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scale = zoom / 100;
  const cssW = Math.round(pageInfo.width * scale);
  const cssH = Math.round(pageInfo.height * scale);

  useEffect(() => {
    let cancelled = false;
    let task: pdfjsLib.RenderTask | null = null;
    doc.getPage(pageInfo.index + 1).then((page) => {
      if (cancelled || !canvasRef.current) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: scale * dpr });
      const canvas = canvasRef.current;
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      task = page.render({ canvas, viewport });
      return task.promise;
    }).catch(() => {});
    return () => {
      cancelled = true;
      try { task?.cancel(); } catch { /* render già terminato */ }
    };
  }, [doc, pageInfo.index, scale]);

  const handleSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editable || tool === 'select') return;
    if ((e.target as HTMLElement).closest('input, textarea, select, button')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xPct = Math.max(0, Math.min(0.95, (e.clientX - rect.left) / rect.width));
    const yPct = Math.max(0, Math.min(0.95, (e.clientY - rect.top) / rect.height));
    onAddAnnotation(pageInfo.index, xPct, yPct);
  };

  const pageAnns = annotations.filter((a) => a.pageIndex === pageInfo.index);

  return (
    <div
      onClick={handleSurfaceClick}
      className={`relative mx-auto bg-white shadow-md border border-slate-200 shrink-0 ${editable && tool !== 'select' ? 'cursor-crosshair' : ''}`}
      style={{ width: cssW, height: cssH }}
    >
      <canvas ref={canvasRef} style={{ width: cssW, height: cssH }} className="block" />

      {editable && pageInfo.widgets.map((w) => {
        if (w.readOnly || !w.fieldName) return null;
        const val = fieldValues[w.fieldName] ?? w.initialValue;
        const style: React.CSSProperties = {
          position: 'absolute',
          left: `${w.xPct * 100}%`,
          top: `${w.yPct * 100}%`,
          width: `${w.wPct * 100}%`,
          height: `${w.hPct * 100}%`
        };
        if (w.fieldType === 'Btn' && w.checkBox) {
          return (
            <input
              key={w.id}
              type="checkbox"
              aria-label={w.fieldName}
              checked={val === true || val === 'Yes' || val === 'On' || val === 'true'}
              onChange={(e) => onFieldChange(w.fieldName, e.target.checked)}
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

      {pageAnns.map((ann) => (
        <div
          key={ann.id}
          style={{
            position: 'absolute',
            left: `${ann.xPct * 100}%`,
            top: `${ann.yPct * 100}%`,
            fontSize: Math.max(9, Math.round((ann.fontSize || (ann.kind === 'check' ? 14 : 10)) * scale))
          }}
          className="group flex items-center gap-0.5 rounded bg-amber-50/90 border border-amber-400 px-1 py-0.5 shadow-sm z-10"
        >
          {ann.kind === 'check' ? (
            <span className="font-bold text-slate-900 px-0.5 select-none">✓</span>
          ) : (
            <input
              type="text"
              autoFocus={!ann.text}
              value={ann.text}
              onChange={(e) => onUpdateAnnotation(ann.id, e.target.value)}
              placeholder={tr('Scrivi…')}
              style={{ width: Math.max(60, Math.min(240, (ann.text.length + 3) * 7.5 * scale)) }}
              className="bg-transparent text-slate-900 focus:outline-none leading-tight"
            />
          )}
          <button
            type="button"
            onClick={() => onRemoveAnnotation(ann.id)}
            aria-label={tr('Rimuovi annotazione')}
            className="text-rose-600 hover:text-rose-800 cursor-pointer p-0.5"
          >
            <Trash2 className="w-3 h-3" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * Visualizzatore PDF nativo basato su `pdfjs-dist` (worker locale offline):
 * - scroll-zoom fluido (rotella del mouse o pulsanti 25%–400%);
 * - modifica diretta dei campi AcroForm nativi e annotazioni testo/spunta/data su PDF piatti;
 * - salvataggio modifiche nel gestionale.
 */
export function PdfInteractiveViewer({
  src,
  editable = false,
  allowCopySave = false,
  onSaveEdits,
  className = ''
}: {
  src: string;
  editable?: boolean;
  allowCopySave?: boolean;
  onSaveEdits?: (edits: PdfEditsPayload, mode: 'overwrite' | 'copy') => Promise<void>;
  className?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageData[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [zoom, setZoom] = useState(110);
  const [wheelZoom, setWheelZoom] = useState(true);
  const [tool, setTool] = useState<ToolMode>('select');
  const [fieldValues, setFieldValues] = useState<Record<string, string | boolean>>({});
  const [annotations, setAnnotations] = useState<PdfAnnotationItem[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    setLoading(true);
    setError('');
    setDoc(null);
    setPages([]);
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
            const fieldName = String(a.fieldName || '');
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
              fieldType: String(a.fieldType || ''),
              checkBox: Boolean(a.checkBox),
              radioButton: Boolean(a.radioButton),
              readOnly: Boolean(a.readOnly),
              multiLine: Boolean(a.multiLine),
              options: Array.isArray(a.options) ? a.options : [],
              exportValue: String(a.exportValue || a.buttonValue || 'Yes'),
              xPct: x1 / vp.width,
              yPct: y1 / vp.height,
              wPct: Math.max(0.012, (x2 - x1) / vp.width),
              hPct: Math.max(0.012, (y2 - y1) / vp.height),
              initialValue: initVal
            });
          }
          pageList.push({ index: i - 1, width: vp.width, height: vp.height, widgets });
        }
        if (!active) { await task.destroy(); return; }
        setDoc(pdf);
        setPages(pageList);
        setFieldValues(initFields);
        // Adatta inizialmente alla larghezza del riquadro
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

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!wheelZoom && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 12 : -12;
      setZoom((z) => clampZoom(z + delta));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [wheelZoom]);

  const handleFieldChange = (name: string, val: string | boolean) => {
    setFieldValues((prev) => ({ ...prev, [name]: val }));
    setDirty(true);
  };

  const handleAddAnnotation = (pageIndex: number, xPct: number, yPct: number) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const text = tool === 'date' ? localDay().split('-').reverse().join('/') : tool === 'check' ? 'X' : '';
    setAnnotations((prev) => [...prev, { id, pageIndex, xPct, yPct, text, kind: tool === 'select' ? 'text' : tool, fontSize: tool === 'check' ? 14 : 10 }]);
    setDirty(true);
    if (tool === 'text') setTool('select');
  };

  const handleUpdateAnnotation = (id: string, text: string) => {
    setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, text } : a)));
    setDirty(true);
  };

  const handleRemoveAnnotation = (id: string) => {
    setAnnotations((prev) => prev.filter((a) => a.id !== id));
    setDirty(true);
  };

  const save = async (mode: 'overwrite' | 'copy') => {
    if (!onSaveEdits) return;
    setSaving(true);
    try {
      await onSaveEdits({ fields: fieldValues, annotations }, mode);
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  const fitWidth = () => {
    const room = scrollRef.current?.clientWidth || 0;
    const w = pages[0]?.width;
    if (room > 60 && w) setZoom(clampZoom(((room - 40) / w) * 100));
  };

  return (
    <div data-pdf-src={src} className={`flex flex-col flex-1 min-w-0 min-h-0 bg-slate-200 ${className}`}>
      <div className="px-2.5 py-1.5 bg-white border-b border-line flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex flex-wrap items-center gap-1">
          <IconButton label={tr('Riduci zoom')} disabled={zoom <= 25} onClick={() => setZoom((z) => clampZoom(z - 15))}><ZoomOut className="w-4 h-4" /></IconButton>
          <button
            type="button"
            onClick={fitWidth}
            title={tr('Adatta alla larghezza')}
            className="px-1.5 py-1 rounded text-xs font-medium tabular-nums text-slate-700 hover:bg-slate-100 cursor-pointer min-w-12"
          >
            {zoom}%
          </button>
          <IconButton label={tr('Aumenta zoom')} disabled={zoom >= 400} onClick={() => setZoom((z) => clampZoom(z + 15))}><ZoomIn className="w-4 h-4" /></IconButton>
          <button
            type="button"
            onClick={() => setWheelZoom((w) => !w)}
            aria-pressed={wheelZoom}
            className={`ml-1 rounded border px-2 py-0.5 text-[11px] font-medium cursor-pointer ${wheelZoom ? 'border-brand bg-sky-50 text-brand-strong' : 'border-field text-slate-600 hover:bg-slate-50'}`}
          >
            {wheelZoom ? tr('Scroll-zoom attivo') : tr('Scroll-zoom (Ctrl+rotella)')}
          </button>
          {pages.length > 0 && <span className="ml-2 text-muted">{tr('{{n}} pag.', { n: pages.length })}</span>}
        </div>

        {editable && (
          <div className="flex flex-wrap items-center gap-1">
            <Button size="xs" variant={tool === 'select' ? 'primary' : 'secondary'} onClick={() => setTool('select')} icon={<MousePointerClick className="w-3.5 h-3.5" />}>{tr('Campi')}</Button>
            <Button size="xs" variant={tool === 'text' ? 'primary' : 'secondary'} onClick={() => setTool('text')} icon={<Type className="w-3.5 h-3.5" />}>{tr('Testo')}</Button>
            <Button size="xs" variant={tool === 'check' ? 'primary' : 'secondary'} onClick={() => setTool('check')} icon={<Check className="w-3.5 h-3.5" />}>{tr('Spunta')}</Button>
            <Button size="xs" variant={tool === 'date' ? 'primary' : 'secondary'} onClick={() => setTool('date')} icon={<Calendar className="w-3.5 h-3.5" />}>{tr('Data')}</Button>
            {onSaveEdits && (
              <>
                <span className="w-px h-5 bg-line mx-1" aria-hidden="true" />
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
            : tool === 'check' ? tr('Clicca sulla pagina del PDF per inserire una spunta ✓.')
              : tr('Clicca sulla pagina del PDF per inserire la data di oggi.')}
        </div>
      )}

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto p-4 space-y-4">
        {loading && <div role="status" className="text-center text-sm text-slate-600 py-8">{tr('Caricamento PDF…')}</div>}
        {error && <div role="alert" className="text-center text-sm text-rose-700 py-8">{error}</div>}
        {doc && pages.map((p) => (
          <PdfPageCanvas
            key={p.index}
            doc={doc}
            pageInfo={p}
            zoom={zoom}
            editable={editable}
            tool={tool}
            fieldValues={fieldValues}
            onFieldChange={handleFieldChange}
            annotations={annotations}
            onAddAnnotation={handleAddAnnotation}
            onUpdateAnnotation={handleUpdateAnnotation}
            onRemoveAnnotation={handleRemoveAnnotation}
          />
        ))}
      </div>
    </div>
  );
}
