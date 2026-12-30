import { useEffect, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, FileStack, Save, X } from 'lucide-react';
import { api, baseHeaders, request, saveAs } from '../../api/client';
import { Button, Checkbox, Dialog, Field, IconButton, Input, Select, useToast } from '../ui';
import { categoryLabel, MEDIA_CATEGORIES } from './Attachments';
import { isImageName, isPdfName } from './FilePreview';
import { tr } from '../../i18n';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

type Row = Record<string, any>;

interface SelectedItem {
  mediaId: number;
  originalName: string;
  category: string;
  isPdf: boolean;
  pageCount: number | null;
  selectedPages: number[];
  thumbs: string[];
  expanded: boolean;
}

const isMergeable = (m: Row) => isPdfName(String(m.originalName || '')) || String(m.mimeType || '').includes('pdf') || isImageName(String(m.originalName || '')) || /\.heic$/i.test(String(m.originalName || ''));

/** Carica miniature a bassa risoluzione di tutte le pagine di un PDF per poter togliere quelle inutili. */
async function loadPdfThumbnails(mediaId: number): Promise<{ pageCount: number; thumbs: string[] }> {
  const res = await fetch(`/api/media/${mediaId}/view`, { credentials: 'include' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
  const thumbs: string[] = [];
  const maxThumbs = Math.min(doc.numPages, 40);
  for (let i = 1; i <= maxThumbs; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 0.25 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));
    await page.render({ canvas, viewport: vp }).promise;
    thumbs.push(canvas.toDataURL('image/jpeg', 0.65));
  }
  const pageCount = doc.numPages;
  await doc.loadingTask.destroy();
  return { pageCount, thumbs };
}

/**
 * Modale per creare un PDF unico da più allegati del cliente (PDF + immagini):
 * selezione, riordino file (su/giù e drag-and-drop), gestione/rimozione pagine inutili, salvataggio ed esportazione.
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
  const mergeable = media.filter(isMergeable);
  const [onlyPractice, setOnlyPractice] = useState(Boolean(defaultContractId));
  const [contractId, setContractId] = useState<string>(defaultContractId ? String(defaultContractId) : '');
  const [category, setCategory] = useState('ALTRO');
  const [fileName, setFileName] = useState(`Fascicolo_${new Date().toISOString().slice(0, 10)}.pdf`);
  const [selected, setSelected] = useState<SelectedItem[]>(() => {
    const initial = defaultContractId ? mergeable.filter((m) => m.contractId === defaultContractId) : [];
    return initial.map((m) => ({
      mediaId: Number(m.id),
      originalName: String(m.originalName),
      category: String(m.category || 'ALTRO'),
      isPdf: isPdfName(String(m.originalName || '')) || String(m.mimeType || '').includes('pdf'),
      pageCount: null,
      selectedPages: [],
      thumbs: [],
      expanded: false
    }));
  });
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const available = onlyPractice && contractId
    ? mergeable.filter((m) => String(m.contractId) === contractId)
    : mergeable;

  useEffect(() => {
    // Pre-carica i conteggi pagina dei PDF aggiunti
    for (const item of selected) {
      if (!item.isPdf || item.pageCount !== null) continue;
      loadPdfThumbnails(item.mediaId)
        .then(({ pageCount, thumbs }) => {
          setSelected((prev) => prev.map((x) => (x.mediaId === item.mediaId && x.pageCount === null
            ? { ...x, pageCount, thumbs, selectedPages: Array.from({ length: pageCount }, (_, i) => i) }
            : x)));
        })
        .catch(() => {
          setSelected((prev) => prev.map((x) => (x.mediaId === item.mediaId ? { ...x, pageCount: 0 } : x)));
        });
    }
  }, [selected]);

  const toggleItem = (m: Row) => {
    const id = Number(m.id);
    setSelected((prev) => {
      if (prev.some((x) => x.mediaId === id)) return prev.filter((x) => x.mediaId !== id);
      return [...prev, {
        mediaId: id,
        originalName: String(m.originalName),
        category: String(m.category || 'ALTRO'),
        isPdf: isPdfName(String(m.originalName || '')) || String(m.mimeType || '').includes('pdf'),
        pageCount: null,
        selectedPages: [],
        thumbs: [],
        expanded: false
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

  const togglePage = (mediaId: number, pageIdx: number) => {
    setSelected((prev) => prev.map((x) => {
      if (x.mediaId !== mediaId) return x;
      const has = x.selectedPages.includes(pageIdx);
      const nextPages = has
        ? x.selectedPages.filter((p) => p !== pageIdx)
        : [...x.selectedPages, pageIdx].sort((a, b) => a - b);
      return { ...x, selectedPages: nextPages };
    }));
  };

  const toggleExpand = (mediaId: number) => {
    setSelected((prev) => prev.map((x) => (x.mediaId === mediaId ? { ...x, expanded: !x.expanded } : x)));
  };

  const runMerge = async (action: 'save' | 'export' | 'both') => {
    if (selected.length === 0) { toast.error(tr('Seleziona almeno un allegato.')); return; }
    const payload = {
      fileName: fileName.trim() || 'Fascicolo_unico.pdf',
      category,
      contractId: contractId ? Number(contractId) : null,
      downloadOnly: action === 'export',
      items: selected.map((s) => ({
        mediaId: s.mediaId,
        ...(s.isPdf && s.pageCount && s.pageCount > 0 ? { pages: s.selectedPages } : {})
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

  return (
    <Dialog
      onClose={onClose}
      aria-label={tr('Crea PDF unico')}
      className="m-auto w-[min(980px,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] p-0 rounded-lg border border-line bg-white shadow-2xl overflow-hidden backdrop:bg-black/60"
    >
      <div className="flex flex-col max-h-[calc(100dvh-2rem)]">
        <div className="px-4 py-3 border-b border-line bg-head flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
            <FileStack className="w-4 h-4 text-brand" aria-hidden="true" />
            {tr('Crea PDF unico (merge, ordine file e gestione pagine)')}
          </div>
          <IconButton label={tr('Chiudi')} onClick={onClose}><X className="w-4 h-4" /></IconButton>
        </div>

        <div className="flex-1 min-h-0 overflow-auto p-4 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold text-slate-900">{tr('1. Scegli gli allegati ({{n}})', { n: available.length })}</h4>
              {contractId && (
                <Checkbox checked={onlyPractice} onChange={(e) => setOnlyPractice(e.target.checked)}>
                  {tr('Solo questa pratica')}
                </Checkbox>
              )}
            </div>
            <ul className="divide-y divide-line rounded-md border border-line max-h-80 overflow-auto">
              {available.length === 0 && <li className="p-3 text-muted text-center">{tr('Nessun PDF o immagine disponibile.')}</li>}
              {available.map((m) => {
                const picked = selected.some((s) => s.mediaId === Number(m.id));
                return (
                  <li key={m.id} className={`p-2.5 flex items-center justify-between gap-2 ${picked ? 'bg-sky-50/70' : 'hover:bg-slate-50'}`}>
                    <Checkbox checked={picked} onChange={() => toggleItem(m)} className="min-w-0 flex-1">
                      <span className="truncate block font-medium text-slate-800" title={m.originalName}>{m.originalName}</span>
                      <span className="text-[11px] text-muted">{categoryLabel(m.category)}</span>
                    </Checkbox>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="space-y-3">
            <h4 className="font-semibold text-slate-900">{tr('2. Ordina i file e rimuovi eventuali pagine inutili ({{n}})', { n: selected.length })}</h4>
            <ul className="space-y-2 max-h-80 overflow-auto pr-1">
              {selected.length === 0 && <li className="rounded-md border border-dashed border-line p-4 text-center text-muted">{tr('Spunta uno o più allegati a sinistra.')}</li>}
              {selected.map((s, idx) => (
                <li
                  key={s.mediaId}
                  draggable
                  onDragStart={() => setDragIndex(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => { if (dragIndex !== null) move(dragIndex, idx); setDragIndex(null); }}
                  className="rounded-md border border-line bg-slate-50/50 p-2 space-y-2"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded bg-brand text-white text-[11px] font-bold flex items-center justify-center shrink-0">{idx + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold text-slate-800" title={s.originalName}>{s.originalName}</div>
                      <div className="text-[11px] text-muted">
                        {s.isPdf
                          ? (s.pageCount === null ? tr('Lettura pagine…') : tr('{{kept}} / {{tot}} pagine incluse', { kept: s.selectedPages.length, tot: s.pageCount }))
                          : tr('Immagine (1 pagina)')}
                      </div>
                    </div>
                    {s.isPdf && s.thumbs.length > 0 && (
                      <Button size="xs" variant="secondary" onClick={() => toggleExpand(s.mediaId)} icon={s.expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}>
                        {tr('Pagine')}
                      </Button>
                    )}
                    <IconButton label={tr('Sposta su')} disabled={idx === 0} onClick={() => move(idx, idx - 1)}><ArrowUp className="w-3.5 h-3.5" /></IconButton>
                    <IconButton label={tr('Sposta giù')} disabled={idx === selected.length - 1} onClick={() => move(idx, idx + 1)}><ArrowDown className="w-3.5 h-3.5" /></IconButton>
                    <IconButton label={tr('Rimuovi')} onClick={() => setSelected((prev) => prev.filter((x) => x.mediaId !== s.mediaId))}><X className="w-3.5 h-3.5" /></IconButton>
                  </div>

                  {s.expanded && s.thumbs.length > 0 && (
                    <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 pt-2 border-t border-line">
                      {s.thumbs.map((thumb, pageIdx) => {
                        const kept = s.selectedPages.includes(pageIdx);
                        return (
                          <button
                            key={pageIdx}
                            type="button"
                            onClick={() => togglePage(s.mediaId, pageIdx)}
                            className={`rounded border p-1 text-center cursor-pointer transition ${kept ? 'border-brand bg-sky-50' : 'border-slate-200 bg-slate-100 opacity-45 line-through'}`}
                          >
                            <img src={thumb} alt={tr('Pag. {{n}}', { n: pageIdx + 1 })} className="w-full h-16 object-contain bg-white rounded-sm" />
                            <span className="block text-[10px] font-medium mt-0.5">{kept ? tr('Pag. {{n}}', { n: pageIdx + 1 }) : tr('Esclusa {{n}}', { n: pageIdx + 1 })}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-line pt-3">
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

        <div className="px-4 py-3 border-t border-line bg-slate-50 flex flex-wrap items-center justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>{tr('Annulla')}</Button>
          <Button onClick={() => void runMerge('export')} disabled={busy || selected.length === 0} icon={<Download className="w-3.5 h-3.5" />}>
            {tr('Esporta PDF')}
          </Button>
          <Button onClick={() => void runMerge('save')} disabled={busy || selected.length === 0} variant="secondary" icon={<Save className="w-3.5 h-3.5" />}>
            {tr('Salva nella scheda cliente')}
          </Button>
          <Button onClick={() => void runMerge('both')} disabled={busy || selected.length === 0} variant="primary" icon={<FileStack className="w-3.5 h-3.5" />}>
            {tr('Salva ed esporta')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
