import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { tr } from '../i18n';
import type { Position } from './AddressMap';
import { Button } from './ui';

export interface MapPoint { key: string; lat: number; lon: number; precision?: Position['precision']; count?: number; label: string; popup?: () => HTMLElement }

/** I punti della zona con più indirizzi: si tolgono solo quelli molto più lontani degli altri dal centro. */
function mainArea(points: MapPoint[]): MapPoint[] {
  if (points.length < 10) return points;
  const middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  const centre = L.latLng(middle(points.map((p) => p.lat)), middle(points.map((p) => p.lon)));
  const far = points.map((p) => ({ p, d: centre.distanceTo([p.lat, p.lon]) })).sort((a, b) => a.d - b.d);
  const limit = far[Math.floor(far.length * 0.85)].d * 2;
  return far.filter((x) => x.d <= limit).map((x) => x.p);
}

/** Mappa Leaflet con le immagini di OpenStreetMap. Si carica solo quando serve. `focus`: si apre sulla zona con più indirizzi. */
export default function LeafletMap({ points, className, focus = false }: { points: MapPoint[]; className: string; focus?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const moved = useRef(false);
  const near = useMemo(() => (focus ? mainArea(points) : points), [points, focus]);
  const show = (list: MapPoint[]) => map.current?.fitBounds(L.latLngBounds(list.map((p) => [p.lat, p.lon])), { padding: [30, 30], maxZoom: list.some((p) => p.precision !== 'comune') ? 16 : 12, animate: false });

  useEffect(() => {
    const m = L.map(box.current!, { zoomControl: false }).setView([42.5, 12.5], 6);
    m.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>');
    L.control.zoom({ zoomInTitle: tr('Ingrandisci'), zoomOutTitle: tr('Riduci') }).addTo(m);
    // OpenStreetMap chiede di sapere da quale programma arriva la richiesta: si manda solo l'indirizzo del sito, mai la pagina
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, referrerPolicy: 'origin', attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>' }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    m.on('dragstart zoomstart', (e) => { if ((e as { originalEvent?: Event }).originalEvent || e.type === 'dragstart') moved.current = true; });
    map.current = m;
    const size = new ResizeObserver(() => m.invalidateSize());
    size.observe(box.current!);
    return () => { size.disconnect(); m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current, group = layer.current;
    if (!m || !group) return;
    group.clearLayers();
    for (const p of points) {
      const many = (p.count ?? 1) > 1, size = many ? 24 : 18;
      const icon = L.divIcon({ className: '', iconSize: [size, size], html: `<span class="map-dot map-dot-${p.precision ?? 'via'}${many ? ' map-dot-many' : ''}">${many ? Number(p.count) : ''}</span>` });
      const mark = L.marker([p.lat, p.lon], { icon, title: p.label, alt: p.label, keyboard: Boolean(p.popup) }).addTo(group);
      if (p.popup) mark.bindPopup(p.popup, { maxHeight: 220 });
    }
    // La vista segue i punti finché l'utente non sposta la mappa
    if (near.length && !moved.current) show(near);
  }, [points, near]);

  return (
    <div className="relative">
      <div ref={box} role="application" aria-label={tr('Mappa')} className={`relative z-0 keep-colors ${className}`} />
      {near.length < points.length && <Button size="xs" className="absolute right-3 top-3 z-10" onClick={() => show(points)}>{tr('Mostra tutti')}</Button>}
    </div>
  );
}
