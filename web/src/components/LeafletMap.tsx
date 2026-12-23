import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { tr } from '../i18n';

export interface MapPoint { key: string; lat: number; lon: number; approx?: boolean; label: string; popup?: () => HTMLElement }

/** Mappa Leaflet con le immagini di OpenStreetMap. Si carica solo quando serve. */
export default function LeafletMap({ points, className }: { points: MapPoint[]; className: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const moved = useRef(false);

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
      // Vuoto = posizione approssimata (solo il comune)
      const icon = L.divIcon({ className: '', iconSize: [18, 18], html: `<span class="map-dot${p.approx ? ' map-dot-approx' : ''}"></span>` });
      const mark = L.marker([p.lat, p.lon], { icon, title: p.label, alt: p.label, keyboard: Boolean(p.popup) }).addTo(group);
      if (p.popup) mark.bindPopup(p.popup, { maxHeight: 220 });
    }
    // La vista segue i punti finché l'utente non sposta la mappa
    if (points.length && !moved.current) m.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lon])), { padding: [30, 30], maxZoom: points.some((p) => !p.approx) ? 16 : 12, animate: false });
  }, [points]);

  return <div ref={box} role="application" aria-label={tr('Mappa')} className={`relative z-0 keep-colors ${className}`} />;
}
