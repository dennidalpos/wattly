import type React from 'react';
import { useEffect, useRef, useState } from 'react';

const NONE = { width: 0, height: 0 };

/**
 * Immagine che si scorre dentro il suo riquadro con scroll-zoom (rotella del mouse) e trascinamento (pan) quando ingrandita.
 * A 100% ci sta tutta, anche girata, senza ingrandirsi oltre la sua misura; lo zoom parte da lì.
 */
export function ImageView({ ref, src, name, zoom, rotation, onZoomChange, onState }: {
  ref?: React.Ref<HTMLImageElement>;
  src: string;
  name: string;
  zoom: number;
  rotation: number;
  onZoomChange?: (nextZoom: number) => void;
  onState: (state: 'ready' | 'failed') => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const [room, setRoom] = useState(NONE);
  const [natural, setNatural] = useState(NONE);

  useEffect(() => {
    const seen = new ResizeObserver(([entry]) => setRoom({ width: entry.contentRect.width, height: entry.contentRect.height }));
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el || !onZoomChange) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaY < 0 ? 15 : -15;
      onZoomChange(Math.max(25, Math.min(400, zoom + step)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, onZoomChange]);

  const sideways = rotation % 180 !== 0;
  const turned = sideways ? { width: natural.height, height: natural.width } : natural;
  const fit = natural.width ? Math.min(1, room.width / turned.width, room.height / turned.height) : 0;
  const width = Math.floor(natural.width * fit * (zoom / 100));
  const height = Math.floor(natural.height * fit * (zoom / 100));
  const canPan = zoom > 100;

  return (
    <div
      ref={box}
      onPointerDown={(e) => {
        if (!canPan || e.button !== 0) return;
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
      </div>
    </div>
  );
}
