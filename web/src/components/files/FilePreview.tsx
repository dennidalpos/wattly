import type React from 'react';
import { ExternalLink } from 'lucide-react';
import { Button, buttonClass, Dialog } from '../ui';
import { useDownload } from './useDownload';
import { tr } from '../../i18n';

export const isPdfName = (name: string) => /\.pdf$/i.test(name);
export const isImageName = (name: string) => /\.(jpe?g|png|webp|bmp)$/i.test(name);
/** Formati che il browser apre da solo; gli altri (Excel, Word…) si scaricano. */
export const canPreview = (name: string) => isPdfName(name) || isImageName(name);

/**
 * Finestra di anteprima di un file salvato nel gestionale (PDF o immagine). `originalUrl` è lo stesso documento sul web;
 * `children` prende il posto dell'anteprima quando serve un trattamento diverso (foto HEIC).
 */
export function FilePreview({ name, viewUrl, downloadUrl, originalUrl, pdf = isPdfName(name), onClose, children }: {
  name: string;
  viewUrl: string;
  downloadUrl: string;
  originalUrl?: string | null;
  pdf?: boolean;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  const download = useDownload();
  return (
    <Dialog onClose={onClose} aria-label={tr('Anteprima {{originalName}}', { originalName: name })} className="m-auto w-[calc(100%-2rem)] max-w-4xl max-h-[90dvh] bg-white text-slate-900 rounded-lg overflow-hidden backdrop:bg-black/70">
      <div className="max-h-[90dvh] flex flex-col">
        <div className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-sm break-all">{name}</span>
          <div className="flex flex-wrap gap-2">
            {originalUrl && (
              <a href={originalUrl} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'xs')}>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Apri originale sul web')}
              </a>
            )}
            <Button onClick={() => download(downloadUrl, name)} size="xs">{tr('Scarica')}</Button>
            <Button onClick={onClose} size="xs">{tr('Chiudi')}</Button>
          </div>
        </div>
        <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center">
          {children ?? (pdf ? (
            <iframe src={viewUrl} className="w-full h-[75vh] bg-white rounded" title={tr('Anteprima PDF')} />
          ) : isImageName(name) ? (
            <img src={viewUrl} alt={name} className="max-h-[75vh] object-contain rounded shadow" />
          ) : (
            <div className="text-sm text-slate-600">{tr('Anteprima non disponibile per questo formato: usa Scarica.')}</div>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
