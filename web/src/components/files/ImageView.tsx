import type React from 'react';
import { useEffect, useRef, useState } from 'react';

export interface OcrWordBox {
  text: string;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

const NONE = { width: 0, height: 0 };

/**
 * Immagine scorrevole nel proprio riquadro:
 * - la rotella del mouse scorre sempre la vista;
 * - Ctrl+rotella (o Cmd+rotella / pinch trackpad) applica zoom centrato sul puntatore;
 * - trascinamento (pan) quando l'immagine è più grande del riquadro;
 * - se presenti `ocrWords`, mostra un layer di testo trasparente e selezionabile sopra l'immagine.
 */
export function ImageView({ ref, src, name, zoom, rotation, ocrWords, onZoomChange, onState }: {
  ref?: React.Ref<HTMLImageElement>;
  src: string;
  name: string;
  zoom: number;
  rotation: number;
  ocrWords?: OcrWordBox[];
  onZoomChange?: (nextZoom: number) => void;
  onState: (state: 'ready' | 'failed') => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const zoomAnchor = useRef<{ relX: number; relY: number; clientX: number; clientY: number; ratio: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const [room, setRoom] = useState(NONE);
  const [natural, setNatural] = useState(NONE);

  useEffect(() => {
    const seen = new ResizeObserver(([entry]) => setRoom({ width: entry.contentRect.width, height: entry.contentRect.height }));
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, []);

  // Applica la compensazione dello scroll dopo il re-render dello zoom per mantenere il punto sotto il cursore
  useEffect(() => {
    const el = box.current;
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
    const el = box.current;
    if (!el || !onZoomChange) return;
    const onWheel = (e: WheelEvent) => {
      // Rotella normale = scroll nativo; Ctrl+rotella (o Cmd+rotella) = zoom
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const step = e.deltaY < 0 ? 15 : -15;
      const next = Math.max(25, Math.min(400, Math.round(zoom + step)));
      if (next === zoom) return;
      const rect = el.getBoundingClientRect();
      zoomAnchor.current = {
        relX: el.scrollLeft + (e.clientX - rect.left),
        relY: el.scrollTop + (e.clientY - rect.top),
        clientX: e.clientX,
        clientY: e.clientY,
        ratio: next / zoom
      };
      onZoomChange(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, onZoomChange]);

  const sideways = rotation % 180 !== 0;
  const turned = sideways ? { width: natural.height, height: natural.width } : natural;
  const fit = natural.width ? Math.min(1, room.width / turned.width, room.height / turned.height) : 0;
  const width = Math.floor(natural.width * fit * (zoom / 100));
  const height = Math.floor(natural.height * fit * (zoom / 100));
  const canPan = zoom > 100 || width > room.width + 2 || height > room.height + 2;
  const hasOcrLayer = Boolean(ocrWords && ocrWords.length > 0 && rotation % 360 === 0 && width > 0 && height > 0);

  return (
    <div
      ref={box}
      onPointerDown={(e) => {
        if (!canPan || e.button !== 0) return;
        if ((e.target as HTMLElement).closest('[data-ocr-layer]')) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        pan.current = { x: e.clientX, y: e.clientY, left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop };
        setPanning(true);
      }}
      onPointerMove={(e) => {
        if (!pan.current) return;
        e.currentTarget.scrollLeft = pan.current.left - (e.clientX - pan.current.x);
        e.currentTarget.scrollTop = pan.current.top - (e.clientY - pan.current.y);
      }}
      onPointerUp={() => { pan.current = null; setPanning(false); }}
      onLostPointerCapture={() => { pan.current = null; setPanning(false); }}
      className={`flex-1 min-w-0 overflow-auto p-3 flex ${canPan ? (panning ? 'cursor-grabbing select-none' : 'cursor-grab') : ''}`}
    >
      <div className="relative m-auto shrink-0" style={sideways ? { width: height, height: width } : { width, height }}>
        <img
          ref={ref}
          src={src}
          alt={name}
          draggable={false}
          onLoad={(e) => { setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight }); onState('ready'); }}
          onError={() => onState('failed')}
          style={{ width, height, transform: `translate(-50%, -50%) rotate(${rotation}deg)` }}
          className="keep-colors absolute left-1/2 top-1/2 max-w-none rounded shadow"
        />
        {hasOcrLayer && (
          <div
            data-ocr-layer
            aria-label="Testo selezionabile OCR"
            className="absolute inset-0 select-text cursor-text overflow-hidden"
            style={{ width, height }}
          >
            {ocrWords!.map((w, i) => (
              <span
                key={i}
                style={{
                  position: 'absolute',
                  left: `${w.xPct * 100}%`,
                  top: `${w.yPct * 100}%`,
                  width: `${Math.max(0.004, w.wPct) * 100}%`,
                  height: `${Math.max(0.008, w.hPct) * 100}%`,
                  fontSize: `${Math.max(7, w.hPct * height * 0.9)}px`,
                  lineHeight: 1
                }}
                className="text-transparent selection:bg-sky-500/35 whitespace-pre overflow-visible"
              >
                {`${w.text} `}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
