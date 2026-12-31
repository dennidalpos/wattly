import React, { useEffect, useRef, useState } from 'react';
import { Crop, Maximize2, X } from 'lucide-react';
import { tr } from '../../i18n';
import { Button, Dialog } from '../ui';
import type { ViewportCapture } from './capture';

interface CropRect { x: number; y: number; width: number; height: number }

/** Overlay a schermo intero stile Lightshot per selezionare l'area da annotare. */
export function ScreenshotCropOverlay({
  capture,
  onConfirm,
  onCancel
}: {
  capture: ViewportCapture;
  onConfirm: (rect: CropRect, fullScreen: boolean) => void;
  onCancel: () => void;
}) {
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [rect, setRect] = useState<CropRect | null>(null);
  const dragging = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
      else if (e.key === 'Enter' && rect && rect.width >= 10 && rect.height >= 10) {
        e.preventDefault();
        onConfirm(rect, false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel, onConfirm, rect]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    dragging.current = true;
    const p = { x: e.clientX, y: e.clientY };
    setStart(p);
    setRect({ x: p.x, y: p.y, width: 0, height: 0 });
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current || !start) return;
    const x = Math.min(start.x, e.clientX);
    const y = Math.min(start.y, e.clientY);
    const width = Math.abs(e.clientX - start.x);
    const height = Math.abs(e.clientY - start.y);
    setRect({ x, y, width, height });
  };

  const onPointerUp = () => {
    if (!dragging.current) return;
    dragging.current = false;
    if (rect && rect.width >= 16 && rect.height >= 16) {
      onConfirm(rect, false);
    }
  };

  const fullScreen = () => {
    onConfirm({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }, true);
  };

  const hasBox = Boolean(rect && rect.width >= 6 && rect.height >= 6);

  return (
    <Dialog
      onClose={onCancel}
      aria-label={tr('Acquisizione schermata')}
      className="fixed inset-0 m-0 p-0 w-screen h-dvh max-w-none max-h-none border-0 bg-slate-950 overflow-hidden backdrop:bg-transparent"
    >
    <div
      data-support-overlay
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className="w-full h-full cursor-crosshair select-none overflow-hidden bg-slate-950 relative"
    >
      <img
        src={capture.dataUrl}
        alt=""
        draggable={false}
        className="w-full h-full object-fill opacity-100 pointer-events-none"
      />

      {/* Maschera scura: se c'è un riquadro lascia scoperta solo l'area selezionata */}
      {hasBox && rect ? (
        <>
          <div className="fixed bg-black/55 pointer-events-none" style={{ left: 0, top: 0, right: 0, height: rect.y }} />
          <div className="fixed bg-black/55 pointer-events-none" style={{ left: 0, top: rect.y + rect.height, right: 0, bottom: 0 }} />
          <div className="fixed bg-black/55 pointer-events-none" style={{ left: 0, top: rect.y, width: rect.x, height: rect.height }} />
          <div className="fixed bg-black/55 pointer-events-none" style={{ left: rect.x + rect.width, top: rect.y, right: 0, height: rect.height }} />
          <div
            className="fixed border-2 border-sky-400 shadow-[0_0_0_1px_rgba(255,255,255,0.65)] pointer-events-none"
            style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
          >
            <div className="absolute -top-6 left-0 rounded bg-slate-900/90 text-white px-1.5 py-0.5 text-[11px] font-mono tabular-nums whitespace-nowrap">
              {Math.round(rect.width)} × {Math.round(rect.height)} px
            </div>
          </div>
        </>
      ) : (
        <div className="fixed inset-0 bg-black/45 pointer-events-none" />
      )}

      {/* Barra istruzioni in alto */}
      <div className="fixed top-4 left-1/2 -translate-x-1/2 flex flex-wrap items-center gap-2 rounded-lg bg-slate-900/95 border border-slate-700 px-3 py-2 text-xs text-white shadow-xl">
        <span className="inline-flex items-center gap-1.5 font-medium pr-1">
          <Crop className="w-4 h-4 text-sky-400" aria-hidden="true" />
          {tr('Trascina per selezionare l\'area da segnalare')}
        </span>
        <Button size="xs" variant="secondary" onClick={fullScreen} icon={<Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />}>
          {tr('Tutta la schermata')}
        </Button>
        <Button size="xs" variant="secondary" onClick={onCancel} icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}>
          {tr('Annulla (Esc)')}
        </Button>
      </div>
    </div>
    </Dialog>
  );
}
