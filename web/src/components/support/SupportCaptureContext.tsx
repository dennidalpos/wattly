import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, FileEdit } from 'lucide-react';
import { tr } from '../../i18n';
import { labelForPath } from '../../context/NavigationTrailContext';
import { useTopDialog, useToast } from '../ui';
import { useConfirm } from '../ui/ConfirmDialog';
import { captureViewport, cropDataUrl, fileToImage, inspectArea, type ViewportCapture } from './capture';
import { ScreenshotAnnotator } from './ScreenshotAnnotator';
import { ScreenshotCropOverlay } from './ScreenshotCropOverlay';
import { SupportDraftModal } from './SupportDraftModal';
import type { AnnotationShape, AreaSpec, CapturedShot, SupportKind } from './types';

interface SupportContextValue {
  shotCount: number;
  draftOpen: boolean;
  openDraft: () => void;
  startCapture: () => void;
}

const SupportCtx = createContext<SupportContextValue>({
  shotCount: 0,
  draftOpen: false,
  openDraft: () => {},
  startCapture: () => {}
});

export function useSupportCapture(): SupportContextValue {
  return useContext(SupportCtx);
}

interface PendingAnnotation {
  id?: string;
  baseDataUrl: string;
  width: number;
  height: number;
  shapes: AnnotationShape[];
  spec: AreaSpec;
}

const defaultSubject = (kind: SupportKind) => {
  // Il titolo di una scheda è il nome del cliente: nell'oggetto va il nome generico della pagina
  const title = labelForPath(window.location.pathname);
  const label = kind === 'bug' ? tr('Segnalazione') : kind === 'idea' ? tr('Suggerimento') : tr('Supporto');
  return `[Wattly v${__WATTLY_VERSION__}] ${label} — ${title}`;
};

/** Provider persistente in `Frame`: mantiene la bozza e gli screenshot anche cambiando pagina tra uno screen e l'altro. */
export function SupportCaptureProvider({ children }: { children: React.ReactNode }) {
  const toast = useToast();
  const confirm = useConfirm();
  const topDialog = useTopDialog();
  const [shots, setShots] = useState<CapturedShot[]>([]);
  const [kind, setKind] = useState<SupportKind>('bug');
  const [subject, setSubject] = useState(() => defaultSubject('bug'));
  const [description, setDescription] = useState('');
  const [steps, setSteps] = useState('');
  const [includeSpecs, setIncludeSpecs] = useState(true);

  const [draftOpen, setDraftOpen] = useState(false);
  const [cropCapture, setCropCapture] = useState<ViewportCapture | null>(null);
  const [annotating, setAnnotating] = useState<PendingAnnotation | null>(null);

  const openDraft = useCallback(() => {
    if (!shots.length && !description.trim()) setSubject(defaultSubject(kind));
    setDraftOpen(true);
  }, [shots.length, description, kind]);

  const startCapture = useCallback(() => {
    setDraftOpen(false);
    // Lascia un frame al browser per chiudere il modale prima della cattura schermo
    setTimeout(() => {
      void (async () => {
        try {
          const cap = await captureViewport();
          setCropCapture(cap);
        } catch (e) {
          const err = e as Error;
          if (err.name === 'NotAllowedError' || /denied|dismiss|cancel/i.test(err.message)) {
            toast.info(tr('Cattura annullata. Puoi anche incollare un\'immagine con Ctrl+V o caricarla nella bozza.'));
          } else {
            toast.error(err.message || tr('Cattura schermo non riuscita.'));
          }
          setDraftOpen(true);
        }
      })();
    }, 120);
  }, [toast]);

  const addImageBlob = useCallback(async (blob: Blob, source: 'paste' | 'upload') => {
    try {
      const img = await fileToImage(blob);
      const spec = inspectArea({ x: 0, y: 0, width: img.width, height: img.height }, source, true);
      setDraftOpen(false);
      setAnnotating({
        baseDataUrl: img.dataUrl,
        width: img.width,
        height: img.height,
        shapes: [],
        spec
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [toast]);

  const onUploadFiles = useCallback((files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (!list.length) {
      toast.error(tr('Seleziona almeno un file immagine (PNG, JPEG, WebP).'));
      return;
    }
    if (list.length === 1) {
      void addImageBlob(list[0], 'upload');
      return;
    }
    // Più immagini insieme: le aggiunge direttamente alla galleria, ciascuna poi annotabile
    void (async () => {
      const added: CapturedShot[] = [];
      for (const f of list) {
        try {
          const img = await fileToImage(f);
          const spec = inspectArea({ x: 0, y: 0, width: img.width, height: img.height }, 'upload', true);
          added.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            baseDataUrl: img.dataUrl,
            annotatedDataUrl: img.dataUrl,
            width: img.width,
            height: img.height,
            shapes: [],
            caption: '',
            spec
          });
        } catch { /* salta file non valido */ }
      }
      if (added.length) {
        setShots((prev) => [...prev, ...added]);
        toast.success(added.length === 1 ? tr('1 immagine aggiunta alla bozza. Clicca sulla miniatura per annotarla.') : tr('{{n}} immagini aggiunte alla bozza. Clicca su una miniatura per annotarla.', { n: added.length }));
      }
    })();
  }, [addImageBlob, toast]);

  // Supporto Ctrl+V quando la bozza è aperta
  useEffect(() => {
    if (!draftOpen || annotating || cropCapture) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const it of items) {
        if (it.type.startsWith('image/')) {
          const blob = it.getAsFile();
          if (blob) {
            e.preventDefault();
            void addImageBlob(blob, 'paste');
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [draftOpen, annotating, cropCapture, addImageBlob]);

  const handleCropConfirm = useCallback(async (rect: { x: number; y: number; width: number; height: number }, fullScreen: boolean) => {
    const cap = cropCapture;
    if (!cap) return;
    setCropCapture(null);
    const spec = inspectArea(rect, 'capture', fullScreen);
    const cropped = await cropDataUrl(cap, rect);
    setAnnotating({
      baseDataUrl: cropped.dataUrl,
      width: cropped.width,
      height: cropped.height,
      shapes: [],
      spec
    });
  }, [cropCapture]);

  const handleSaveAnnotated = useCallback((annotatedDataUrl: string, shapes: AnnotationShape[]) => {
    const pending = annotating;
    if (!pending) return;
    setAnnotating(null);
    if (pending.id) {
      setShots((prev) => prev.map((s) => (s.id === pending.id ? { ...s, annotatedDataUrl, shapes } : s)));
    } else {
      const shot: CapturedShot = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        baseDataUrl: pending.baseDataUrl,
        annotatedDataUrl,
        width: pending.width,
        height: pending.height,
        shapes,
        caption: '',
        spec: pending.spec
      };
      setShots((prev) => [...prev, shot]);
    }
    setDraftOpen(true);
  }, [annotating]);

  const handleClearAll = useCallback(async () => {
    if (!(await confirm({ title: tr('Svuotare la bozza?'), message: tr('Schermate, descrizione e passi scritti vanno persi.'), confirmLabel: tr('Svuota bozza'), danger: true }))) return;
    setShots([]);
    setDescription('');
    setSteps('');
    setSubject(defaultSubject(kind));
  }, [kind, confirm]);

  const value = useMemo<SupportContextValue>(() => ({
    shotCount: shots.length,
    draftOpen,
    openDraft,
    startCapture
  }), [shots.length, draftOpen, openDraft, startCapture]);

  return (
    <SupportCtx value={value}>
      {children}

      {/* Pillola discreta quando l'utente naviga verso un'altra pagina per catturare uno screen in più */}
      {shots.length > 0 && !draftOpen && !cropCapture && !annotating && createPortal(
        <div data-support-overlay className="fixed bottom-4 right-4 z-50 flex items-center gap-1.5 rounded-full border border-brand bg-white shadow-lg px-2 py-1.5 text-xs">
          <button
            type="button"
            onClick={startCapture}
            className="inline-flex items-center gap-1.5 rounded-full bg-brand px-2.5 py-1 font-semibold text-white hover:bg-brand-strong cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" aria-hidden="true" />
            {tr('Screen #{{n}}', { n: shots.length + 1 })}
          </button>
          <button
            type="button"
            onClick={openDraft}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-100 cursor-pointer"
          >
            <FileEdit className="w-3.5 h-3.5" aria-hidden="true" />
            {tr('Bozza ({{n}})', { n: shots.length })}
          </button>
        </div>,
        topDialog ?? document.body
      )}

      {cropCapture && (
        <ScreenshotCropOverlay
          capture={cropCapture}
          onConfirm={(r, full) => void handleCropConfirm(r, full)}
          onCancel={() => { setCropCapture(null); setDraftOpen(true); }}
        />
      )}

      {annotating && (
        <ScreenshotAnnotator
          baseDataUrl={annotating.baseDataUrl}
          width={annotating.width}
          height={annotating.height}
          initialShapes={annotating.shapes}
          onSave={handleSaveAnnotated}
          onCancel={() => { setAnnotating(null); setDraftOpen(true); }}
        />
      )}

      {draftOpen && (
        <SupportDraftModal
          kind={kind}
          subject={subject}
          description={description}
          steps={steps}
          includeSpecs={includeSpecs}
          shots={shots}
          onKindChange={(k) => { setKind(k); if (!description.trim()) setSubject(defaultSubject(k)); }}
          onSubjectChange={setSubject}
          onDescriptionChange={setDescription}
          onStepsChange={setSteps}
          onIncludeSpecsChange={setIncludeSpecs}
          onCaptionChange={(id, caption) => setShots((prev) => prev.map((s) => (s.id === id ? { ...s, caption } : s)))}
          onMoveShot={(id, dir) => setShots((prev) => {
            const idx = prev.findIndex((s) => s.id === id);
            const next = idx + dir;
            if (idx < 0 || next < 0 || next >= prev.length) return prev;
            const copy = [...prev];
            [copy[idx], copy[next]] = [copy[next], copy[idx]];
            return copy;
          })}
          onRemoveShot={(id) => setShots((prev) => prev.filter((s) => s.id !== id))}
          onEditShot={(shot) => {
            setDraftOpen(false);
            setAnnotating({
              id: shot.id,
              baseDataUrl: shot.baseDataUrl,
              width: shot.width,
              height: shot.height,
              shapes: shot.shapes,
              spec: shot.spec
            });
          }}
          onStartCapture={startCapture}
          onUploadFiles={onUploadFiles}
          onClearAll={() => void handleClearAll()}
          onClose={() => setDraftOpen(false)}
        />
      )}
    </SupportCtx>
  );
}
