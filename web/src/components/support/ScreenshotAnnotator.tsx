import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Check, EyeOff, Highlighter, MessageSquarePlus, Pencil, Redo2, Square, Trash2, Undo2, X } from 'lucide-react';
import { tr } from '../../i18n';
import { Button, Dialog, IconButton, Input } from '../ui';
import { drawShape, loadImage, renderAnnotatedPng } from './capture';
import { ANNOT_COLORS, ANNOT_SIZES, type AnnotationShape, type AnnotTool, type Point } from './types';

/** Editor annotazioni su canvas (stile Lightshot): freccia, riquadro, evidenziatore, matita, testo/callout numerato, oscuramento privacy, undo/redo. */
export function ScreenshotAnnotator({
  baseDataUrl,
  width,
  height,
  initialShapes = [],
  onSave,
  onCancel
}: {
  baseDataUrl: string;
  width: number;
  height: number;
  initialShapes?: AnnotationShape[];
  onSave: (annotatedDataUrl: string, shapes: AnnotationShape[]) => void;
  onCancel: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const [imgReady, setImgReady] = useState(false);

  const [tool, setTool] = useState<AnnotTool>('arrow');
  const [color, setColor] = useState<string>(ANNOT_COLORS[0]);
  const [size, setSize] = useState<number>(ANNOT_SIZES[1]);
  const [history, setHistory] = useState<AnnotationShape[][]>(() => [initialShapes]);
  const [step, setStep] = useState(0);
  const [draftShape, setDraftShape] = useState<AnnotationShape | null>(null);
  const [pendingText, setPendingText] = useState<{ x: number; y: number; value: string; number: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const drawing = useRef(false);
  const draftRef = useRef<AnnotationShape | null>(null);

  const shapes = useMemo(() => history[step] ?? [], [history, step]);

  const nextNumber = () => {
    const used = shapes.filter((s) => s.tool === 'text' && s.number != null).map((s) => s.number!);
    return used.length ? Math.max(...used) + 1 : 1;
  };

  useEffect(() => {
    let active = true;
    loadImage(baseDataUrl).then((img) => {
      if (!active) return;
      baseImgRef.current = img;
      setImgReady(true);
    }).catch(() => {});
    return () => { active = false; };
  }, [baseDataUrl]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const img = baseImgRef.current;
    if (!canvas || !img) return;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const s of shapes) drawShape(g, s, img);
    if (draftShape) drawShape(g, draftShape, img);
  }, [shapes, draftShape]);

  useEffect(() => {
    if (imgReady) redraw();
  }, [imgReady, redraw]);

  const pushShapes = useCallback((next: AnnotationShape[]) => {
    setHistory((prev) => [...prev.slice(0, step + 1), next]);
    setStep((s) => s + 1);
  }, [step]);

  const undo = useCallback(() => setStep((s) => Math.max(0, s - 1)), []);
  const redo = useCallback(() => setStep((s) => Math.min(history.length - 1, s + 1)), [history.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  const toCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    if (pendingText) return;
    const pt = toCanvasPoint(e);
    if (tool === 'text') {
      setPendingText({ x: pt.x, y: pt.y, value: '', number: nextNumber() });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const shape: AnnotationShape = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tool,
      color,
      size,
      points: [pt]
    };
    draftRef.current = shape;
    setDraftShape(shape);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !draftRef.current) return;
    const pt = toCanvasPoint(e);
    const prev = draftRef.current;
    const next: AnnotationShape = prev.tool === 'pen' || prev.tool === 'highlight'
      ? { ...prev, points: [...prev.points, pt] }
      : { ...prev, points: [prev.points[0], pt] };
    draftRef.current = next;
    setDraftShape(next);
  };

  const finishStroke = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const finished = draftRef.current;
    draftRef.current = null;
    if (finished) {
      const start = finished.points[0];
      const end = finished.points[finished.points.length - 1];
      const moved = Math.hypot(end.x - start.x, end.y - start.y);
      if (moved >= 4 || finished.points.length > 2) {
        pushShapes([...shapes, finished]);
      }
    }
    setDraftShape(null);
  };

  /** Le annotazioni con il commento che si sta scrivendo. */
  const withText = (): AnnotationShape[] => {
    if (!pendingText) return shapes;
    return [
      ...shapes,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tool: 'text',
        color,
        size,
        points: [{ x: pendingText.x, y: pendingText.y }],
        text: pendingText.value.trim(),
        number: pendingText.number
      }
    ];
  };
  const confirmText = () => {
    if (!pendingText) return;
    pushShapes(withText());
    setPendingText(null);
  };

  const handleSave = async () => {
    setSaving(true);
    // «Salva» con un commento ancora aperto lo tiene, se vi si è scritto
    const all = pendingText?.value.trim() ? withText() : shapes;
    try {
      const dataUrl = await renderAnnotatedPng(baseDataUrl, width, height, all);
      onSave(dataUrl, all);
    } finally {
      setSaving(false);
    }
  };

  const tools: Array<{ id: AnnotTool; label: string; icon: typeof ArrowUpRight }> = [
    { id: 'arrow', label: tr('Freccia'), icon: ArrowUpRight },
    { id: 'rect', label: tr('Riquadro'), icon: Square },
    { id: 'highlight', label: tr('Evidenziatore'), icon: Highlighter },
    { id: 'pen', label: tr('Matita'), icon: Pencil },
    { id: 'text', label: tr('Commento'), icon: MessageSquarePlus },
    { id: 'blur', label: tr('Oscura dati'), icon: EyeOff }
  ];

  return (
    <Dialog
      onClose={onCancel}
      aria-label={tr('Annota screenshot')}
      className="m-auto w-[min(1200px,calc(100vw-1rem))] max-h-[calc(100dvh-1rem)] p-0 rounded-lg border border-line bg-white text-slate-900 shadow-2xl overflow-hidden backdrop:bg-black/75"
    >
      <div data-support-overlay className="flex flex-col max-h-[calc(100dvh-1rem)]">
        {/* Toolbar strumenti */}
        <div className="px-3 py-2 border-b border-line bg-head flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label={tr('Strumenti di annotazione')}>
            {tools.map((t) => {
              const Icon = t.icon;
              return (
                <Button
                  key={t.id}
                  size="xs"
                  variant={tool === t.id ? 'primary' : 'secondary'}
                  onClick={() => setTool(t.id)}
                  title={t.label}
                  icon={<Icon className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  <span className="max-sm:hidden">{t.label}</span>
                </Button>
              );
            })}
          </div>

          <span className="w-px h-5 bg-line max-md:hidden" aria-hidden="true" />

          {/* Colori */}
          <div className="flex items-center gap-1" role="group" aria-label={tr('Colore tratto')}>
            {ANNOT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={tr('Colore {{c}}', { c })}
                aria-pressed={color === c}
                style={{ backgroundColor: c }}
                className={`w-5 h-5 rounded-full border-2 cursor-pointer transition-transform ${color === c ? 'border-slate-900 scale-110 ring-1 ring-white' : 'border-white shadow-xs'}`}
              />
            ))}
          </div>

          {/* Spessori */}
          <div className="flex items-center gap-1" role="group" aria-label={tr('Spessore tratto')}>
            {ANNOT_SIZES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSize(s)}
                aria-label={tr('Spessore {{s}} px', { s })}
                aria-pressed={size === s}
                className={`w-7 h-7 rounded border flex items-center justify-center cursor-pointer ${size === s ? 'border-brand bg-sky-50' : 'border-line bg-white hover:bg-slate-50'}`}
              >
                <span className="rounded-full bg-slate-800 block" style={{ width: s + 4, height: s + 4 }} />
              </button>
            ))}
          </div>

          <span className="w-px h-5 bg-line max-md:hidden" aria-hidden="true" />

          <div className="flex items-center gap-1">
            <IconButton label={tr('Annulla (Ctrl+Z)')} disabled={step <= 0} onClick={undo}><Undo2 className="w-4 h-4" /></IconButton>
            <IconButton label={tr('Ripristina (Ctrl+Y)')} disabled={step >= history.length - 1} onClick={redo}><Redo2 className="w-4 h-4" /></IconButton>
            <IconButton label={tr('Pulisci annotazioni')} disabled={shapes.length === 0} onClick={() => pushShapes([])}><Trash2 className="w-4 h-4" /></IconButton>
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            <Button size="xs" onClick={onCancel} icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}>{tr('Annulla')}</Button>
            <Button size="xs" variant="primary" loading={saving} onClick={() => void handleSave()} icon={<Check className="w-3.5 h-3.5" aria-hidden="true" />}>
              {tr('Salva nella bozza')}
            </Button>
          </div>
        </div>

        {/* Area canvas */}
        <div className="flex-1 min-h-[260px] overflow-auto bg-slate-800 p-4 flex items-center justify-center">
          <div className="relative inline-block shadow-2xl border border-slate-600 bg-white">
            <canvas
              ref={canvasRef}
              width={width}
              height={height}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={finishStroke}
              onLostPointerCapture={finishStroke}
              className={`block max-w-full max-h-[calc(100dvh-11rem)] w-auto h-auto touch-none ${tool === 'text' ? 'cursor-text' : 'cursor-crosshair'}`}
            />
          </div>
        </div>

        {/* Barra inserimento commento quando lo strumento Testo è cliccato */}
        {pendingText ? (
          <form
            onSubmit={(e) => { e.preventDefault(); confirmText(); }}
            className="px-3 py-2 border-t border-amber-300 bg-amber-50 flex flex-wrap items-center gap-2 text-xs shrink-0"
          >
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full font-bold text-white shrink-0" style={{ backgroundColor: color }}>
              {pendingText.number}
            </span>
            <Input
              data-autofocus
              autoFocus
              value={pendingText.value}
              onChange={(e) => setPendingText({ ...pendingText, value: e.target.value })}
              placeholder={tr('Scrivi un breve commento per il punto {{n}} (opzionale)…', { n: pendingText.number })}
              className="flex-1 min-w-48 bg-white"
            />
            <Button type="submit" size="xs" variant="primary">{tr('Inserisci nota')}</Button>
            <Button type="button" size="xs" onClick={() => setPendingText(null)}>{tr('Annulla')}</Button>
          </form>
        ) : (
          <div className="px-3 py-1.5 border-t border-line bg-head text-[11px] text-muted flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span>
              {tool === 'blur'
                ? tr('Trascina sopra codici fiscali, IBAN o nomi reali per oscurarli prima di inviare.')
                : tool === 'text'
                  ? tr('Clicca sull\'immagine per aggiungere un numero di riferimento con commento.')
                  : tr('Trascina sull\'immagine per disegnare. Usa Ctrl+Z per annullare.')}
            </span>
            <span className="font-mono tabular-nums">{width} × {height} px · {shapes.length} {tr('annotazioni')}</span>
          </div>
        )}
      </div>
    </Dialog>
  );
}
