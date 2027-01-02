import { labelForPath } from '../../context/NavigationTrailContext';
import type { AnnotationShape, AreaSpec, Point } from './types';

export interface ViewportCapture {
  dataUrl: string;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
}

/** Cattura la finestra/scheda corrente tramite API nativa `getDisplayMedia` (silenziosa in Wattly.exe). */
export async function captureViewport(): Promise<ViewportCapture> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error('La cattura schermo non è disponibile in questo browser. Usa Incolla (Ctrl+V) o Carica immagine.');
  }
  const constraints = {
    video: { displaySurface: 'browser' },
    audio: false,
    preferCurrentTab: true
  } as DisplayMediaStreamOptions;
  const stream = await navigator.mediaDevices.getDisplayMedia(constraints);
  const tracks = stream.getTracks();
  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Impossibile leggere il fotogramma dello schermo.'));
      setTimeout(() => reject(new Error('Tempo scaduto durante la cattura schermo.')), 10_000);
    });
    await video.play();
    // Breve attesa di 1 frame per evitare immagini nere su alcune GPU Windows
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

    const width = video.videoWidth || window.innerWidth;
    const height = video.videoHeight || window.innerHeight;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('Canvas non disponibile per acquisire lo screenshot.');
    g.drawImage(video, 0, 0, width, height);
    return {
      dataUrl: canvas.toDataURL('image/png'),
      width,
      height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      dpr: width / Math.max(1, window.innerWidth)
    };
  } finally {
    for (const t of tracks) {
      try { t.stop(); } catch { /* già fermato */ }
    }
  }
}

/** Converte un File immagine (upload o Ctrl+V) in dataUrl PNG con dimensioni reali. */
export async function fileToImage(file: Blob): Promise<{ dataUrl: string; width: number; height: number }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Impossibile leggere il file immagine.'));
    reader.readAsDataURL(file);
  });
  const img = await loadImage(dataUrl);
  return { dataUrl, width: img.naturalWidth, height: img.naturalHeight };
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Immagine non valida.'));
    img.src = src;
  });
}

/**
 * Raccoglie solo specifiche strutturali dell'area selezionata (route, titolo pagina, nomi card/tabelle/dialog/aria-label).
 * Non legge MAI valori di input o testo di righe clienti, per tutelare la privacy: la pagina è indicata con il suo nome generico, perché il
 * titolo di una scheda è il nome del cliente e i filtri nell'indirizzo possono contenere ciò che si è cercato.
 */
export function inspectArea(
  rect: { x: number; y: number; width: number; height: number },
  source: AreaSpec['source'],
  fullScreen: boolean
): AreaSpec {
  const vw = window.innerWidth || 1;
  const vh = window.innerHeight || 1;
  const pageTitle = labelForPath(window.location.pathname);
  const uiLabels = new Set<string>();

  if (source === 'capture' && rect.width > 4 && rect.height > 4) {
    const xs = [rect.x + rect.width * 0.15, rect.x + rect.width * 0.5, rect.x + rect.width * 0.85];
    const ys = [rect.y + rect.height * 0.15, rect.y + rect.height * 0.5, rect.y + rect.height * 0.85];
    for (const x of xs) {
      for (const y of ys) {
        const stack = document.elementsFromPoint(
          Math.max(0, Math.min(vw - 1, x)),
          Math.max(0, Math.min(vh - 1, y))
        );
        for (const el of stack) {
          if (!(el instanceof HTMLElement)) continue;
          if (el.closest('[data-support-overlay]')) continue;
          if (el.tagName === 'DIALOG' && el.hasAttribute('open')) {
            const label = el.getAttribute('aria-label')?.trim();
            uiLabels.add(label ? `Modale: ${label.slice(0, 48)}` : 'Finestra modale');
          }
          const table = el.closest('table');
          if (table) {
            const cap = table.querySelector('caption')?.textContent?.trim();
            if (cap) uiLabels.add(`Tabella: ${cap.slice(0, 48)}`);
          }
          const section = el.closest('section');
          if (section) {
            const h = section.querySelector('h2, h3')?.textContent?.trim();
            if (h) uiLabels.add(`Sezione: ${h.slice(0, 48)}`);
          }
          if (el.matches('.app-topbar') || el.closest('.app-topbar')) {
            uiLabels.add('Barra superiore (TopBar)');
          }
          if (el.matches('.app-sidebar') || el.closest('.app-sidebar')) {
            uiLabels.add('Menu laterale');
          }
          const role = el.getAttribute('role');
          if (role === 'tablist' || el.matches('nav[aria-label]')) {
            const n = el.getAttribute('aria-label')?.trim();
            if (n) uiLabels.add(`Navigazione: ${n.slice(0, 40)}`);
          }
          if (uiLabels.size >= 6) break;
        }
        if (uiLabels.size >= 6) break;
      }
    }
  }

  return {
    route: window.location.pathname,
    pageTitle,
    capturedAt: new Date().toISOString(),
    viewport: { width: vw, height: vh },
    crop: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      widthPct: Math.min(100, Math.round((rect.width / vw) * 100)),
      heightPct: Math.min(100, Math.round((rect.height / vh) * 100))
    },
    fullScreen,
    source,
    uiElements: [...uiLabels].slice(0, 6),
    theme: document.documentElement.getAttribute('data-theme') || 'light',
    density: document.documentElement.getAttribute('data-density') || 'normal',
    userAgent: navigator.userAgent.slice(0, 120)
  };
}

/** Ritaglia un rettangolo espresso in coordinate viewport da una cattura ad alta risoluzione. */
export async function cropDataUrl(
  cap: ViewportCapture,
  rect: { x: number; y: number; width: number; height: number }
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(cap.dataUrl);
  const sx = Math.max(0, Math.floor(rect.x * cap.dpr));
  const sy = Math.max(0, Math.floor(rect.y * cap.dpr));
  const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.ceil(rect.width * cap.dpr)));
  const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.ceil(rect.height * cap.dpr)));
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const g = canvas.getContext('2d')!;
  g.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return { dataUrl: canvas.toDataURL('image/png'), width: sw, height: sh };
}

/** Disegna una singola annotazione su un canvas 2D in coordinate immagine reali. */
export function drawShape(g: CanvasRenderingContext2D, shape: AnnotationShape, baseImg?: HTMLImageElement): void {
  const pts = shape.points;
  if (!pts.length) return;
  const start = pts[0];
  const end = pts[pts.length - 1];
  const scaleFactor = Math.max(1, (g.canvas.width || 1000) / 1000);
  const strokeW = Math.max(2, shape.size * scaleFactor);

  g.save();
  if (shape.tool === 'blur') {
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    const w = Math.max(4, Math.abs(end.x - start.x));
    const h = Math.max(4, Math.abs(end.y - start.y));
    // Pixelatura vera (campiona e ridisegna a blocchi) + velo opaco per impedire la lettura dei dati oscurati
    if (baseImg) {
      const block = Math.max(10, Math.round(14 * scaleFactor));
      const tmpW = Math.max(1, Math.ceil(w / block));
      const tmpH = Math.max(1, Math.ceil(h / block));
      const tmp = document.createElement('canvas');
      tmp.width = tmpW;
      tmp.height = tmpH;
      const tg = tmp.getContext('2d');
      if (tg) {
        tg.drawImage(baseImg, x, y, w, h, 0, 0, tmpW, tmpH);
        g.imageSmoothingEnabled = false;
        g.drawImage(tmp, 0, 0, tmpW, tmpH, x, y, w, h);
        g.imageSmoothingEnabled = true;
      }
      g.fillStyle = 'rgba(15, 23, 42, 0.45)';
      g.fillRect(x, y, w, h);
    } else {
      g.fillStyle = '#0f172a';
      g.fillRect(x, y, w, h);
    }
    g.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    g.setLineDash([6 * scaleFactor, 4 * scaleFactor]);
    g.lineWidth = Math.max(1, scaleFactor);
    g.strokeRect(x, y, w, h);
  } else if (shape.tool === 'rect') {
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    const w = end.x - start.x;
    const h = end.y - start.y;
    g.strokeStyle = shape.color;
    g.lineWidth = strokeW;
    g.lineJoin = 'round';
    g.strokeRect(x, y, Math.abs(w), Math.abs(h));
  } else if (shape.tool === 'arrow') {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const len = Math.hypot(dx, dy);
    const head = Math.max(12 * scaleFactor, strokeW * 3.8);
    const angle = Math.atan2(dy, dx);
    g.strokeStyle = shape.color;
    g.fillStyle = shape.color;
    g.lineWidth = strokeW;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(start.x, start.y);
    if (len > head * 0.6) {
      g.lineTo(end.x - head * 0.7 * Math.cos(angle), end.y - head * 0.7 * Math.sin(angle));
    } else {
      g.lineTo(end.x, end.y);
    }
    g.stroke();
    g.beginPath();
    g.moveTo(end.x, end.y);
    g.lineTo(end.x - head * Math.cos(angle - Math.PI / 6), end.y - head * Math.sin(angle - Math.PI / 6));
    g.lineTo(end.x - head * Math.cos(angle + Math.PI / 6), end.y - head * Math.sin(angle + Math.PI / 6));
    g.closePath();
    g.fill();
  } else if (shape.tool === 'highlight') {
    g.strokeStyle = shape.color;
    g.globalAlpha = 0.36;
    g.lineWidth = Math.max(14 * scaleFactor, strokeW * 4.5);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    strokePolyline(g, pts);
  } else if (shape.tool === 'pen') {
    g.strokeStyle = shape.color;
    g.lineWidth = strokeW;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    strokePolyline(g, pts);
  } else if (shape.tool === 'text') {
    const label = shape.text?.trim() || '';
    const r = Math.max(12, Math.round(13 * scaleFactor));
    if (shape.number != null) {
      g.fillStyle = shape.color;
      g.beginPath();
      g.arc(start.x, start.y, r, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#ffffff';
      g.lineWidth = Math.max(1.5, 2 * scaleFactor);
      g.stroke();
      g.fillStyle = '#ffffff';
      g.font = `700 ${Math.round(r * 1.15)}px "Segoe UI", system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(shape.number), start.x, start.y + 0.5);
    }
    if (label) {
      const fontSize = Math.max(13, Math.round((13 + shape.size) * scaleFactor));
      g.font = `600 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      const padX = 8 * scaleFactor;
      const padY = 5 * scaleFactor;
      const tw = g.measureText(label).width;
      const bx = shape.number != null ? start.x + r + 6 * scaleFactor : start.x;
      const by = start.y - (fontSize + padY * 2) / 2;
      g.fillStyle = 'rgba(255, 255, 255, 0.96)';
      g.strokeStyle = shape.color;
      g.lineWidth = Math.max(1.5, 2 * scaleFactor);
      roundRect(g, bx, by, tw + padX * 2, fontSize + padY * 2, 6 * scaleFactor);
      g.fill();
      g.stroke();
      g.fillStyle = '#0f172a';
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(label, bx + padX, by + (fontSize + padY * 2) / 2);
    }
  }
  g.restore();
}

function strokePolyline(g: CanvasRenderingContext2D, pts: Point[]) {
  g.beginPath();
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
  g.stroke();
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rad, y);
  g.arcTo(x + w, y, x + w, y + h, rad);
  g.arcTo(x + w, y + h, x, y + h, rad);
  g.arcTo(x, y + h, x, y, rad);
  g.arcTo(x, y, x + w, y, rad);
  g.closePath();
}

/** Genera il PNG finale con immagine base e tutte le annotazioni sovrapposte. */
export async function renderAnnotatedPng(
  baseDataUrl: string,
  width: number,
  height: number,
  shapes: AnnotationShape[]
): Promise<string> {
  const img = await loadImage(baseDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = width || img.naturalWidth;
  canvas.height = height || img.naturalHeight;
  const g = canvas.getContext('2d')!;
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  for (const s of shapes) drawShape(g, s, img);
  return canvas.toDataURL('image/png');
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, b64] = dataUrl.split(',');
  const mime = /data:([^;]+)/.exec(meta)?.[1] || 'image/png';
  const raw = atob(b64 || '');
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return new Blob([out], { type: mime });
}
