import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { tr } from '../../i18n';
import type { Kind, Position } from './AddressMap';
import { Button } from '../ui';

export interface MapPoint { key: string; lat: number; lon: number; precision?: Position['precision']; kind?: Kind | null; count?: number; label: string; popup?: () => HTMLElement }

/** Colore = tipo di cliente, riempimento = quanto è preciso il punto. */
export const dotClass = (kind?: Kind | null, precision?: Position['precision'], many = false): string =>
  `map-dot map-dot-${kind ?? 'altro'} map-dot-${precision ?? 'via'}${many ? ' map-dot-many' : ''}`;

const ITALY: L.LatLngBoundsLiteral = [[36.6, 6.6], [47.1, 18.6]];

function iconOf(p: MapPoint): L.DivIcon {
  const many = (p.count ?? 1) > 1, size = many ? 24 : 18;
  return L.divIcon({ className: '', iconSize: [size, size], html: `<span class="${dotClass(p.kind, p.precision, many)}">${many ? Number(p.count) : ''}</span>` });
}

/**
 * Mappa Leaflet con le immagini di OpenStreetMap. Si carica solo quando serve e si apre su tutti i punti.
 * `onMove`: i segni si spostano trascinandoli o con le frecce.
 */
export default function LeafletMap({ points, className, maxZoom, onMove }: { points: MapPoint[]; className: string; maxZoom?: number; onMove?: (lat: number, lon: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const marks = useRef(new Map<string, { mark: L.Marker; look: string }>());
  const latest = useRef(new Map<string, MapPoint>());
  const move = useRef(onMove);
  const auto = useRef(false);
  const touched = useRef(false);
  const [moved, setMoved] = useState(false);
  const movable = Boolean(onMove);

  const showAll = useCallback((list: MapPoint[]) => {
    auto.current = true;
    map.current?.fitBounds(list.length ? L.latLngBounds(list.map((p) => [p.lat, p.lon])) : L.latLngBounds(ITALY), { padding: [30, 30], maxZoom: maxZoom ?? (list.some((p) => p.precision !== 'comune') ? 16 : 12), animate: false });
    auto.current = false;
  }, [maxZoom]);

  useEffect(() => {
    const m = L.map(box.current!, { zoomControl: false }).fitBounds(ITALY, { animate: false });
    m.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>');
    L.control.zoom({ zoomInTitle: tr('Ingrandisci'), zoomOutTitle: tr('Riduci') }).addTo(m);
    // OpenStreetMap chiede di sapere da quale programma arriva la richiesta: si manda solo l'indirizzo del sito, mai la pagina
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, referrerPolicy: 'origin', attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>' }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    // Da qui la vista è quella scelta dall'utente: i punti nuovi non la cambiano più. Anche leggere un riquadro conta
    m.on('dragstart zoomstart popupopen keydown', () => { if (!auto.current) { touched.current = true; setMoved(true); } });
    map.current = m;
    const size = new ResizeObserver(() => m.invalidateSize());
    size.observe(box.current!);
    const known = marks.current;
    return () => { size.disconnect(); m.remove(); map.current = null; known.clear(); };
  }, []);

  useEffect(() => { move.current = onMove; }, [onMove]);

  // Si toccano solo i segni cambiati: ridisegnarli tutti chiuderebbe il riquadro che l'utente sta leggendo
  useEffect(() => {
    const group = layer.current;
    if (!group) return;
    latest.current = new Map(points.map((p) => [p.key, p]));
    for (const [key, { mark }] of marks.current) if (!latest.current.has(key)) { mark.remove(); marks.current.delete(key); }
    for (const p of points) {
      const look = [p.kind, p.precision, p.count, p.label, movable].join('|');
      const old = marks.current.get(p.key);
      if (old && old.look === look) { old.mark.setLatLng([p.lat, p.lon]); continue; }
      if (old && !movable && !old.mark.options.draggable) {
        old.mark.setIcon(iconOf(p));
        old.mark.getElement()?.setAttribute('title', p.label);
        old.look = look;
        continue;
      }
      old?.mark.remove();
      const mark = L.marker([p.lat, p.lon], { icon: iconOf(p), title: p.label, alt: p.label, keyboard: Boolean(p.popup) || movable, draggable: movable }).addTo(group);
      if (p.popup) mark.bindPopup(() => latest.current.get(p.key)?.popup?.() ?? '', { maxHeight: 220 });
      if (movable) {
        const tell = () => { touched.current = true; const at = mark.getLatLng(); move.current?.(at.lat, at.lng); };
        mark.on('dragend', tell);
        mark.getElement()?.addEventListener('keydown', (e) => {
          const step = ({ ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] } as Record<string, [number, number]>)[e.key];
          const m = map.current;
          if (!step || !m) return;
          e.preventDefault();
          e.stopPropagation();
          const by = e.shiftKey ? 20 : 4;
          mark.setLatLng(m.containerPointToLatLng(m.latLngToContainerPoint(mark.getLatLng()).add([step[0] * by, step[1] * by])));
          tell();
        });
      }
      marks.current.set(p.key, { mark, look });
    }
    if (!touched.current) showAll(points);
  }, [points, movable, showAll]);

  return (
    <div className="relative">
      <div ref={box} role="application" aria-label={tr('Mappa forniture')} className={`relative z-0 keep-colors ${className}`} />
      {moved && !movable && points.length > 1 && <Button size="xs" className="absolute right-3 top-3 z-10" onClick={() => { showAll(points); touched.current = false; setMoved(false); }}>{tr('Mostra tutti')}</Button>}
    </div>
  );
}
