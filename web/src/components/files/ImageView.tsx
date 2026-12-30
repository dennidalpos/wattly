import type React from 'react';
import { useEffect, useRef, useState } from 'react';

const NONE = { width: 0, height: 0 };

/**
 * Immagine che si scorre dentro il suo riquadro. A 100% ci sta tutta, anche girata, senza ingrandirsi oltre la sua misura; lo zoom parte
 * da lì. Il posto che occupa è quello dell'immagine girata: con il solo `transform` una parte resterebbe fuori, senza poterla raggiungere.
 */
export function ImageView({ ref, src, name, zoom, rotation, onState }: {
  ref: React.Ref<HTMLImageElement>;
  src: string;
  name: string;
  zoom: number;
  rotation: number;
  onState: (state: 'ready' | 'failed') => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(NONE);
  const [natural, setNatural] = useState(NONE);
  useEffect(() => {
    const seen = new ResizeObserver(([entry]) => setRoom({ width: entry.contentRect.width, height: entry.contentRect.height }));
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, []);

  const sideways = rotation % 180 !== 0;
  const turned = sideways ? { width: natural.height, height: natural.width } : natural;
  const fit = natural.width ? Math.min(1, room.width / turned.width, room.height / turned.height) : 0;
  const width = Math.floor(natural.width * fit * (zoom / 100));
  const height = Math.floor(natural.height * fit * (zoom / 100));
  return (
    <div ref={box} className="flex-1 min-w-0 overflow-auto p-3 flex">
      <div className="relative m-auto shrink-0" style={sideways ? { width: height, height: width } : { width, height }}>
        <img
          ref={ref}
          src={src}
          alt={name}
          onLoad={(e) => { setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight }); onState('ready'); }}
          onError={() => onState('failed')}
          style={{ width, height, transform: `translate(-50%, -50%) rotate(${rotation}deg)` }}
          className="keep-colors absolute left-1/2 top-1/2 max-w-none rounded shadow"
        />
      </div>
    </div>
  );
}
