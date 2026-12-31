import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileStack,
  Maximize2,
  Minimize2,
  RotateCw,
  Save,
  X,
  ZoomIn
} from 'lucide-react';
import { localDay } from '@shared/local-day';
import { api, baseHeaders, request, saveAs } from '../../api/client';
import { Button, Checkbox, Dialog, Field, IconButton, Input, Select, useToast } from '../ui';
import { useSupportCapture } from '../support/SupportCaptureContext';
import { categoryLabel, MEDIA_CATEGORIES } from './Attachments';
import { isImageName, isPdfName } from './FilePreview';
import { tr } from '../../i18n';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

type Row = Record<string, any>;
type PageSizeMode = 'md' | 'lg' | 'xl';

interface SelectedItem {
  mediaId: number;
  originalName: string;
  category: string;
  isPdf: boolean;
  pageCount: number | null;
  selectedPages: number[];
  rotations: Record<number, number>;
  error?: boolean;
}

const isMergeable = (m: Row) =>
  isPdfName(String(m.originalName || '')) ||
  String(m.mimeType || '').includes('pdf') ||
  isImageName(String(m.originalName || '')) ||
  /\.heic$/i.test(String(m.originalName || ''));

const SIZE_CLASSES: Record<PageSizeMode, { grid: string; imgH: string; renderScale: number }> = {
  md: { grid: 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4', imgH: 'h-64', renderScale: 0.7 },
  lg: { grid: 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3', imgH: 'h-80', renderScale: 0.9 },
  xl: { grid: 'grid-cols-1 md:grid-cols-2', imgH: 'h-[28rem]', renderScale: 1.15 }
};

/** Singola pagina PDF renderizzata in modo lazy quando entra nello schermo, con rotazione live. */
function ComposerPdfPageThumb({
  doc,
  pageIdx,
  rotation,
  kept,
  imgHeightClass,
  renderScale,
  onToggle,
  onRotate,
  onInspect
}: {
  doc: pdfjsLib.PDFDocumentProxy;
  pageIdx: number;
  rotation: number;
  kept: boolean;
  imgHeightClass: string;
  renderScale: number;
  onToggle: () => void;
  onRotate: () => void;
  onInspect: () => void;
}) {
  const holderRef = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState('');
  const [visible, setVisible] = useState(pageIdx < 8);

  useEffect(() => {
    if (visible) return;
    const el = holderRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) { setVisible(true); io.disconnect(); } },
      { rootMargin: '250px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    doc.getPage(pageIdx + 1).then(async (page) => {
      if (cancelled) return;
      const vp = page.getViewport({ scale: renderScale, rotation: (page.rotate + rotation) % 360 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      await page.render({ canvas, viewport: vp }).promise;
      if (!cancelled) setSrc(canvas.toDataURL('image/jpeg', 0.82));
      page.cleanup();
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [doc, pageIdx, rotation, renderScale, visible]);

  return (
    <div
      ref={holderRef}
      className={`rounded-lg border-2 p-2 flex flex-col gap-2 transition ${kept ? 'border-brand bg-sky-50/40 shadow-xs' : 'border-slate-200 bg-slate-100/80 opacity-60'}`}
    >
      <div className="flex items-center justify-between gap-1 text-xs">
        <span className={`font-semibold tabular-nums ${kept ? 'text-slate-900' : 'text-slate-500 line-through'}`}>
          {tr('Pag. {{n}}', { n: pageIdx + 1 })}
        </span>
        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${kept ? 'bg-emerald-100 text-emerald-900' : 'bg-rose-100 text-rose-800'}`}>
          {kept ? tr('Inclusa') : tr('Esclusa')}
        </span>
      </div>
      <button
        type="button"
        onClick={onInspect}
        title={tr('Clicca per ingrandire e leggere la pagina')}
        className={`relative w-full ${imgHeightClass} bg-white rounded border border-line flex items-center justify-center overflow-hidden cursor-zoom-in hover:border-brand`}
      >
        {src ? (
          <img src={src} alt={tr('Pagina {{n}}', { n: pageIdx + 1 })} className="w-full h-full object-contain" />
        ) : (
          <span className="text-xs text-muted">{tr('Caricamento…')}</span>
        )}
      </button>
      <div className="flex items-center gap-1">
        <Button size="xs" variant={kept ? 'secondary' : 'primary'} onClick={onToggle} className="flex-1">
          {kept ? <X className="w-3.5 h-3.5" aria-hidden="true" /> : <Check className="w-3.5 h-3.5" aria-hidden="true" />}
          {kept ? tr('Escludi') : tr('Includi')}
        </Button>
        <IconButton label={tr('Ruota pagina 90°')} title={tr('Ruota 90°')} onClick={onRotate}><RotateCw className="w-3.5 h-3.5" /></IconButton>
        <IconButton label={tr('Ingrandisci pagina')} title={tr('Ispeziona pagina')} onClick={onInspect}><ZoomIn className="w-3.5 h-3.5" /></IconButton>
      </div>
    </div>
  );
}

/** Anteprima ad alta risoluzione di una singola pagina per leggerla chiaramente prima di includerla o scartarla. */
function PageInspectorOverlay({
  item,
  doc,
  pageIdx,
  onChangePage,
  onToggleKeep,
  onRotate,
  onClose
}: {
  item: SelectedItem;
  doc: pdfjsLib.PDFDocumentProxy | null;
  pageIdx: number;
  onChangePage: (next: number) => void;
  onToggleKeep: () => void;
  onRotate: () => void;
  onClose: () => void;
}) {
  const [imgSrc, setImgSrc] = useState('');
  const rotation = item.rotations[pageIdx] || 0;
  const kept = item.isPdf ? item.selectedPages.includes(pageIdx) : true;
  const total = item.isPdf ? (item.pageCount || 1) : 1;

  useEffect(() => {
    if (!item.isPdf) {
      const isHeic = /\.heic$/i.test(item.originalName);
      setImgSrc(isHeic ? `/api/media/${item.mediaId}/preview` : `/api/media/${item.mediaId}/view`);
      return;
    }
    if (!doc) return;
    let cancelled = false;
    setImgSrc('');
    doc.getPage(pageIdx + 1).then(async (page) => {
      if (cancelled) return;
      const vp = page.getViewport({ scale: 1.75, rotation: (page.rotate + rotation) % 360 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      await page.render({ canvas, viewport: vp }).promise;
      if (!cancelled) setImgSrc(canvas.toDataURL('image/png'));
      page.cleanup();
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [doc, item, pageIdx, rotation]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && pageIdx > 0) { e.preventDefault(); onChangePage(pageIdx - 1); }
      else if (e.key === 'ArrowRight' && pageIdx < total - 1) { e.preventDefault(); onChangePage(pageIdx + 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pageIdx, total, onChangePage]);

  return (
    <Dialog
      onClose={onClose}
      aria-label={tr('Ispezione pagina {{n}}', { n: pageIdx + 1 })}
      className="m-auto w-[min(1100px,calc(100vw-1.5rem))] h-[calc(100dvh-1.5rem)] p-0 rounded-lg border border-line bg-white shadow-2xl overflow-hidden backdrop:bg-black/75"
    >
      <div className="h-full flex flex-col">
        <div className="px-3 py-2 border-b border-line bg-head flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <IconButton label={tr('Pagina precedente')} disabled={pageIdx <= 0} onClick={() => onChangePage(pageIdx - 1)}><ChevronLeft className="w-4 h-4" /></IconButton>
            <span className="font-semibold text-slate-900 tabular-nums">{tr('Pag. {{n}} / {{tot}}', { n: pageIdx + 1, tot: total })}</span>
            <IconButton label={tr('Pagina successiva')} disabled={pageIdx >= total - 1} onClick={() => onChangePage(pageIdx + 1)}><ChevronRight className="w-4 h-4" /></IconButton>
            <span className="truncate text-muted max-w-64">{item.originalName}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {item.isPdf && (
              <Button size="xs" variant={kept ? 'dangerOutline' : 'primary'} onClick={onToggleKeep}>
                {kept ? tr('Escludi questa pagina') : tr('Includi questa pagina')}
              </Button>
            )}
            <Button size="xs" onClick={onRotate} icon={<RotateCw className="w-3.5 h-3.5" />}>{tr('Ruota 90°')}</Button>
            <Button size="xs" onClick={onClose} icon={<X className="w-3.5 h-3.5" />}>{tr('Chiudi')}</Button>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-auto bg-slate-200 p-4 flex items-start justify-center">
          {imgSrc ? (
            <img
              src={imgSrc}
              alt={tr('Pagina {{n}}', { n: pageIdx + 1 })}
              style={!item.isPdf && rotation ? { transform: `rotate(${rotation}deg)` } : undefined}
              className="max-w-full bg-white shadow-lg rounded"
            />
          ) : (
            <div className="m-auto text-sm text-slate-600">{tr('Caricamento pagina ad alta risoluzione…')}</div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * Modale per creare un PDF unico da più allegati del cliente (PDF + immagini):
 * - area ampia di anteprima pagine grandi e nitide con selettore dimensione (Media / Grande / Molto grande);
 * - ispezione a schermo intero con zoom alta risoluzione, frecce pagina e rotazione 90°;
 * - riordino file (su/giù e drag-and-drop), selezione/esclusione rapida pagine, esportazione e salvataggio.
 */
export function PdfComposerModal({
  clientId,
  media,
  contracts,
  defaultContractId,
  onSaved,
  onClose
}: {
  clientId: number;
  media: Row[];
  contracts: Row[];
  defaultContractId?: number | null;
  onSaved: () => Promise<void> | void;
  onClose: () => void;
}) {
  const toast = useToast();
  const { startCapture } = useSupportCapture();
  const mergeable = media.filter(isMergeable);
  const [onlyPractice, setOnlyPractice] = useState(Boolean(defaultContractId));
  const [contractId, setContractId] = useState<string>(defaultContractId ? String(defaultContractId) : '');
  const [category, setCategory] = useState('ALTRO');
  const [fileName, setFileName] = useState(`Fascicolo_${localDay()}.pdf`);
  const [maximized, setMaximized] = useState(false);
  const [sizeMode, setSizeMode] = useState<PageSizeMode>('lg');
  const [selected, setSelected] = useState<SelectedItem[]>(() => {
    const initial = defaultContractId ? mergeable.filter((m) => m.contractId === defaultContractId) : [];
    return initial.map((m) => ({
      mediaId: Number(m.id),
      originalName: String(m.originalName),
      category: String(m.category || 'ALTRO'),
      isPdf: isPdfName(String(m.originalName || '')) || String(m.mimeType || '').includes('pdf'),
      pageCount: null,
      selectedPages: [],
      rotations: {}
    }));
  });
  const [activeMediaId, setActiveMediaId] = useState<number | null>(() => selected[0]?.mediaId ?? null);
  const [inspectingPage, setInspectingPage] = useState<number | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const docsRef = useRef<Map<number, pdfjsLib.PDFDocumentProxy>>(new Map());
  const loadingIdsRef = useRef<Set<number>>(new Set());
  const [, setDocsRev] = useState(0);

  const available = onlyPractice && contractId
    ? mergeable.filter((m) => String(m.contractId) === contractId)
    : mergeable;

  // Distrugge i PDF caricati alla chiusura del modale
  useEffect(() => () => {
    for (const d of docsRef.current.values()) void d.loadingTask.destroy();
    docsRef.current.clear();
  }, []);

  // Carica i documenti PDF una sola volta in memoria per anteprime veloci e nitide
  useEffect(() => {
    for (const item of selected) {
      if (!item.isPdf || item.pageCount !== null || loadingIdsRef.current.has(item.mediaId)) continue;
      loadingIdsRef.current.add(item.mediaId);
      fetch(`/api/media/${item.mediaId}/view`, { credentials: 'include' })
        .then((res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.arrayBuffer(); })
        .then((buf) => pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise)
        .then((doc) => {
          docsRef.current.set(item.mediaId, doc);
          setSelected((prev) => prev.map((x) => (x.mediaId === item.mediaId
            ? { ...x, pageCount: doc.numPages, selectedPages: Array.from({ length: doc.numPages }, (_, i) => i) }
            : x)));
          setDocsRev((r) => r + 1);
        })
        .catch(() => {
          setSelected((prev) => prev.map((x) => (x.mediaId === item.mediaId ? { ...x, pageCount: 0, error: true } : x)));
        })
        .finally(() => { loadingIdsRef.current.delete(item.mediaId); });
    }
  }, [selected]);

  const toggleItem = (m: Row) => {
    const id = Number(m.id);
    setSelected((prev) => {
      if (prev.some((x) => x.mediaId === id)) {
        const next = prev.filter((x) => x.mediaId !== id);
        if (activeMediaId === id) setActiveMediaId(next[0]?.mediaId ?? null);
        return next;
      }
      setActiveMediaId(id);
      return [...prev, {
        mediaId: id,
        originalName: String(m.originalName),
        category: String(m.category || 'ALTRO'),
        isPdf: isPdfName(String(m.originalName || '')) || String(m.mimeType || '').includes('pdf'),
        pageCount: null,
        selectedPages: [],
        rotations: {}
      }];
    });
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= selected.length || from === to) return;
    setSelected((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };

  const togglePage = useCallback((mediaId: number, pageIdx: number) => {
    setSelected((prev) => prev.map((x) => {
      if (x.mediaId !== mediaId) return x;
      const has = x.selectedPages.includes(pageIdx);
      const nextPages = has
        ? x.selectedPages.filter((p) => p !== pageIdx)
        : [...x.selectedPages, pageIdx].sort((a, b) => a - b);
      return { ...x, selectedPages: nextPages };
    }));
  }, []);

  const rotatePage = useCallback((mediaId: number, pageIdx: number) => {
    setSelected((prev) => prev.map((x) => {
      if (x.mediaId !== mediaId) return x;
      const cur = x.rotations[pageIdx] || 0;
      return { ...x, rotations: { ...x.rotations, [pageIdx]: (cur + 90) % 360 } };
    }));
  }, []);

  const bulkPages = (mediaId: number, mode: 'all' | 'none' | 'invert') => {
    setSelected((prev) => prev.map((x) => {
      if (x.mediaId !== mediaId || !x.pageCount) return x;
      const all = Array.from({ length: x.pageCount }, (_, i) => i);
      const nextPages = mode === 'all' ? all : mode === 'none' ? [] : all.filter((i) => !x.selectedPages.includes(i));
      return { ...x, selectedPages: nextPages };
    }));
  };

  const activeItem = selected.find((s) => s.mediaId === activeMediaId) ?? selected[0] ?? null;
  const activeDoc = activeItem ? (docsRef.current.get(activeItem.mediaId) ?? null) : null;
  const totalIncludedPages = selected.reduce((sum, s) => sum + (s.isPdf ? s.selectedPages.length : 1), 0);

  const runMerge = async (action: 'save' | 'export' | 'both') => {
    if (selected.length === 0) { toast.error(tr('Seleziona almeno un allegato.')); return; }
    if (totalIncludedPages === 0) { toast.error(tr('Includi almeno una pagina prima di generare il PDF.')); return; }
    const payload = {
      fileName: fileName.trim() || 'Fascicolo_unico.pdf',
      category,
      contractId: contractId ? Number(contractId) : null,
      downloadOnly: action === 'export',
      items: selected.map((s) => ({
        mediaId: s.mediaId,
        ...(s.isPdf && s.pageCount && s.pageCount > 0 ? { pages: s.selectedPages } : {}),
        ...(Object.keys(s.rotations).length > 0 ? { rotations: s.rotations } : {})
      }))
    };
    setBusy(true);
    try {
      if (action === 'export') {
        const res = await request(`/api/media/client/${clientId}/merge`, {
          method: 'POST',
          credentials: 'include',
          headers: baseHeaders(),
          body: JSON.stringify(payload)
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({})) as { error?: string };
          throw new Error(err.error || `HTTP ${res.status}`);
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        saveAs(url, payload.fileName.endsWith('.pdf') ? payload.fileName : `${payload.fileName}.pdf`);
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        toast.success(tr('PDF unico esportato.'));
        return;
      }
      const created = await api<{ file: Row; pageCount: number }>(`/api/media/client/${clientId}/merge`, {
        method: 'POST',
        body: JSON.stringify({ ...payload, downloadOnly: false })
      });
      toast.success(tr('PDF unico salvato nella scheda cliente ({{n}} pagine).', { n: created.pageCount }));
      await onSaved();
      if (action === 'both') {
        const res = await request(`/api/media/${created.file.id}/download`, { credentials: 'include' });
        if (res.ok) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          saveAs(url, String(created.file.originalName));
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        }
      }
      onClose();
    } catch (e) {
      toast.error(tr('Unione PDF non riuscita: {{message}}', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const sizeCfg = SIZE_CLASSES[sizeMode];

  return (
    <Dialog
      onClose={onClose}
      aria-label={tr('Crea PDF unico')}
      className={`m-auto p-0 rounded-lg border border-line bg-white shadow-2xl overflow-hidden backdrop:bg-black/65 ${
        maximized ? 'w-screen h-dvh max-w-none max-h-none rounded-none' : 'w-[min(1440px,calc(100vw-1.5rem))] h-[calc(100dvh-1.5rem)] max-w-none max-h-none'
      }`}
    >
      <div className="flex flex-col h-full">
        <div className="px-4 py-2.5 border-b border-line bg-head flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
            <FileStack className="w-4 h-4 text-brand" aria-hidden="true" />
            {tr('Crea PDF unico')}
            <span className="text-xs font-normal text-muted tabular-nums">
              ({tr('{{files}} file · {{pages}} pagine incluse', { files: selected.length, pages: totalIncludedPages })})
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button size="xs" onClick={startCapture} icon={<Camera className="w-3.5 h-3.5" aria-hidden="true" />}>{tr('Screenshot')}</Button>
            <IconButton label={maximized ? tr('Ripristina dimensione') : tr('Ingrandisci finestra')} onClick={() => setMaximized((m) => !m)}>
              {maximized ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </IconButton>
            <IconButton label={tr('Chiudi')} onClick={onClose}><X className="w-4 h-4" /></IconButton>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col lg:flex-row text-xs">
          {/* Colonna sinistra: selezione, ordine e opzioni output */}
          <aside className="w-full lg:w-80 xl:w-96 shrink-0 border-b lg:border-b-0 lg:border-r border-line bg-slate-50/40 flex flex-col min-h-0 max-h-72 lg:max-h-none">
            <div className="flex-1 min-h-0 overflow-auto p-3 space-y-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-semibold text-slate-900">{tr('1. Allegati disponibili ({{n}})', { n: available.length })}</h4>
                  {contractId && (
                    <Checkbox checked={onlyPractice} onChange={(e) => setOnlyPractice(e.target.checked)}>
                      {tr('Solo pratica')}
                    </Checkbox>
                  )}
                </div>
                <ul className="divide-y divide-line rounded-md border border-line bg-white max-h-48 overflow-auto">
                  {available.length === 0 && <li className="p-3 text-muted text-center">{tr('Nessun PDF o immagine disponibile.')}</li>}
                  {available.map((m) => {
                    const picked = selected.some((s) => s.mediaId === Number(m.id));
                    return (
                      <li key={m.id} className={`p-2 flex items-center gap-2 ${picked ? 'bg-sky-50/70' : 'hover:bg-slate-50'}`}>
                        <Checkbox checked={picked} onChange={() => toggleItem(m)} className="min-w-0 flex-1">
                          <span className="truncate block font-medium text-slate-800" title={m.originalName}>{m.originalName}</span>
                          <span className="text-[11px] text-muted">{categoryLabel(m.category)}</span>
                        </Checkbox>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="space-y-2">
                <h4 className="font-semibold text-slate-900">{tr('2. Ordine nel PDF unico ({{n}})', { n: selected.length })}</h4>
                <ul className="space-y-1.5">
                  {selected.length === 0 && (
                    <li className="rounded-md border border-dashed border-line p-3 text-center text-muted bg-white">
                      {tr('Spunta uno o più allegati sopra per vedere e gestire le pagine a destra.')}
                    </li>
                  )}
                  {selected.map((s, idx) => {
                    const isActive = activeItem?.mediaId === s.mediaId;
                    return (
                      <li
                        key={s.mediaId}
                        draggable
                        onDragStart={() => setDragIndex(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => { if (dragIndex !== null) move(dragIndex, idx); setDragIndex(null); }}
                        onClick={() => setActiveMediaId(s.mediaId)}
                        className={`rounded-md border p-2 cursor-pointer transition ${isActive ? 'border-brand bg-sky-50 ring-1 ring-brand/30' : 'border-line bg-white hover:bg-slate-50'}`}
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="w-5 h-5 rounded bg-brand text-white text-[11px] font-bold flex items-center justify-center shrink-0">{idx + 1}</span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-semibold text-slate-900" title={s.originalName}>{s.originalName}</div>
                            <div className="text-[11px] text-muted tabular-nums">
                              {s.isPdf
                                ? (s.pageCount === null ? tr('Lettura pagine…') : s.error ? tr('Errore lettura PDF') : tr('{{kept}} / {{tot}} pagine incluse', { kept: s.selectedPages.length, tot: s.pageCount }))
                                : tr('Immagine (1 pagina)')}
                            </div>
                          </div>
                          <div className="flex items-center shrink-0" onClick={(e) => e.stopPropagation()}>
                            <IconButton label={tr('Sposta su')} disabled={idx === 0} onClick={() => move(idx, idx - 1)}><ArrowUp className="w-3.5 h-3.5" /></IconButton>
                            <IconButton label={tr('Sposta giù')} disabled={idx === selected.length - 1} onClick={() => move(idx, idx + 1)}><ArrowDown className="w-3.5 h-3.5" /></IconButton>
                            <IconButton label={tr('Rimuovi')} onClick={() => setSelected((prev) => {
                              const next = prev.filter((x) => x.mediaId !== s.mediaId);
                              if (activeMediaId === s.mediaId) setActiveMediaId(next[0]?.mediaId ?? null);
                              return next;
                            })}><X className="w-3.5 h-3.5" /></IconButton>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="space-y-2.5 border-t border-line pt-3">
                <h4 className="font-semibold text-slate-900">{tr('3. Output')}</h4>
                <Field label={tr('Nome del PDF unico')}>
                  <Input value={fileName} onChange={(e) => setFileName(e.target.value)} />
                </Field>
                <Field label={tr('Categoria')}>
                  <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                    {MEDIA_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </Select>
                </Field>
                <Field label={tr('Collega a pratica (opzionale)')}>
                  <Select value={contractId} onChange={(e) => setContractId(e.target.value)}>
                    <option value="">{tr('Solo scheda cliente')}</option>
                    {contracts.map((c) => <option key={c.id} value={c.id}>{c.supplierName} {tr(c.commodity)} {c.offerName ? `· ${c.offerName}` : ''}</option>)}
                  </Select>
                </Field>
              </div>
            </div>
          </aside>

          {/* Area principale destra: griglia grande delle pagine */}
          <main className="flex-1 min-w-0 flex flex-col min-h-0 bg-slate-100/70">
            {activeItem ? (
              <>
                <div className="px-4 py-2 border-b border-line bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-slate-900 truncate" title={activeItem.originalName}>{activeItem.originalName}</div>
                    <div className="text-[11px] text-muted">
                      {tr('Clicca una pagina per ingrandirla e leggerla a schermo intero. Usa Ruota per raddrizzare scansioni storte.')}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeItem.isPdf && activeItem.pageCount && activeItem.pageCount > 0 && (
                      <>
                        <Button size="xs" onClick={() => bulkPages(activeItem.mediaId, 'all')}>{tr('Includi tutte')}</Button>
                        <Button size="xs" onClick={() => bulkPages(activeItem.mediaId, 'none')}>{tr('Escludi tutte')}</Button>
                        <Button size="xs" onClick={() => bulkPages(activeItem.mediaId, 'invert')}>{tr('Inverti')}</Button>
                        <span className="w-px h-5 bg-line mx-1" aria-hidden="true" />
                      </>
                    )}
                    <span className="text-[11px] text-muted">{tr('Dimensione:')}</span>
                    {([['md', tr('Media')], ['lg', tr('Grande')], ['xl', tr('Molto grande')]] as const).map(([key, label]) => (
                      <Button key={key} size="xs" variant={sizeMode === key ? 'primary' : 'secondary'} onClick={() => setSizeMode(key)}>
                        {label}
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-auto p-4">
                  {activeItem.isPdf ? (
                    activeDoc && activeItem.pageCount && activeItem.pageCount > 0 ? (
                      <div className={`grid ${sizeCfg.grid} gap-4`}>
                        {Array.from({ length: activeItem.pageCount }, (_, pageIdx) => (
                          <ComposerPdfPageThumb
                            key={`${activeItem.mediaId}-${pageIdx}-${sizeMode}`}
                            doc={activeDoc}
                            pageIdx={pageIdx}
                            rotation={activeItem.rotations[pageIdx] || 0}
                            kept={activeItem.selectedPages.includes(pageIdx)}
                            imgHeightClass={sizeCfg.imgH}
                            renderScale={sizeCfg.renderScale}
                            onToggle={() => togglePage(activeItem.mediaId, pageIdx)}
                            onRotate={() => rotatePage(activeItem.mediaId, pageIdx)}
                            onInspect={() => setInspectingPage(pageIdx)}
                          />
                        ))}
                      </div>
                    ) : activeItem.error ? (
                      <div className="p-8 text-center text-rose-700">{tr('Impossibile leggere le pagine di questo PDF.')}</div>
                    ) : (
                      <div className="p-8 text-center text-muted">{tr('Caricamento anteprima pagine…')}</div>
                    )
                  ) : (
                    <div className="max-w-xl mx-auto rounded-lg border-2 border-brand bg-white p-3 space-y-2 shadow-sm">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900">{tr('Immagine (1 pagina)')}</span>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-semibold">{tr('Inclusa')}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setInspectingPage(0)}
                        className="w-full h-96 bg-slate-50 rounded border border-line flex items-center justify-center overflow-hidden cursor-zoom-in"
                      >
                        <img
                          src={/\.heic$/i.test(activeItem.originalName) ? `/api/media/${activeItem.mediaId}/preview` : `/api/media/${activeItem.mediaId}/view`}
                          alt={activeItem.originalName}
                          style={activeItem.rotations[0] ? { transform: `rotate(${activeItem.rotations[0]}deg)` } : undefined}
                          className="max-w-full max-h-full object-contain"
                        />
                      </button>
                      <div className="flex items-center justify-end gap-1">
                        <Button size="xs" onClick={() => rotatePage(activeItem.mediaId, 0)} icon={<RotateCw className="w-3.5 h-3.5" />}>{tr('Ruota 90°')}</Button>
                        <Button size="xs" onClick={() => setInspectingPage(0)} icon={<ZoomIn className="w-3.5 h-3.5" />}>{tr('Ingrandisci')}</Button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="m-auto p-8 text-center text-muted space-y-2">
                <FileStack className="w-10 h-10 mx-auto text-slate-400" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-700">{tr('Seleziona gli allegati nella colonna a sinistra')}</p>
                <p className="text-xs">{tr('Potrai vedere ogni pagina in grande, ruotarla, leggerla ad alta risoluzione ed escludere quelle inutili.')}</p>
              </div>
            )}
          </main>
        </div>

        <div className="px-4 py-2.5 border-t border-line bg-slate-50 flex flex-wrap items-center justify-end gap-2 shrink-0">
          <Button onClick={onClose} disabled={busy}>{tr('Annulla')}</Button>
          <Button onClick={() => void runMerge('export')} disabled={busy || totalIncludedPages === 0} icon={<Download className="w-3.5 h-3.5" />}>
            {tr('Esporta PDF')}
          </Button>
          <Button onClick={() => void runMerge('save')} disabled={busy || totalIncludedPages === 0} variant="secondary" icon={<Save className="w-3.5 h-3.5" />}>
            {tr('Salva nella scheda cliente')}
          </Button>
          <Button onClick={() => void runMerge('both')} disabled={busy || totalIncludedPages === 0} variant="primary" icon={<FileStack className="w-3.5 h-3.5" />}>
            {tr('Salva ed esporta')}
          </Button>
        </div>
      </div>

      {activeItem && inspectingPage !== null && (
        <PageInspectorOverlay
          item={activeItem}
          doc={activeDoc}
          pageIdx={inspectingPage}
          onChangePage={setInspectingPage}
          onToggleKeep={() => togglePage(activeItem.mediaId, inspectingPage)}
          onRotate={() => rotatePage(activeItem.mediaId, inspectingPage)}
          onClose={() => setInspectingPage(null)}
        />
      )}
    </Dialog>
  );
}
