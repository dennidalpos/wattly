import { useCallback, useEffect, useState } from 'react';
import { ArrowUp, Folder, FolderOpen, HardDrive, Loader2 } from 'lucide-react';
import { api } from '../../api/client';
import { useLatest } from '../../lib/useLatest';
import { tr } from '../../i18n';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Notice } from './Feedback';
import { useToast } from './Toast';

interface Capabilities { nativePicker: boolean; platform: string }
interface DirectoryListing {
  path: string;
  parent: string | null;
  drives: string[];
  dirs: Array<{ name: string; path: string; restricted?: boolean }>;
}

/**
 * Hook condiviso per scegliere una cartella sul PC su cui gira Wattly:
 * - in locale su Windows (`nativePicker: true`) apre il dialogo nativo `FolderBrowserDialog`;
 * - da un altro PC in LAN (o su OS non Windows) apre il modale `FolderPickerModal` in-app.
 */
export function useFolderPicker(enabled = true) {
  const toast = useToast();
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [picking, setPicking] = useState(false);
  const [modal, setModal] = useState<{ initialDir: string; title: string; resolve: (val: string | null) => void } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    api<Capabilities>('/api/system/folders/capabilities')
      .then(setCaps)
      .catch(() => setCaps({ nativePicker: false, platform: '' }));
  }, [enabled]);

  const pick = useCallback(async (options?: { initialDir?: string; title?: string }): Promise<string | null> => {
    const initialDir = options?.initialDir?.trim() || '';
    const title = options?.title || tr('Scegli una cartella');
    if (caps?.nativePicker) {
      setPicking(true);
      try {
        const res = await api<{ cancelled: boolean; path?: string }>('/api/system/folders/pick', {
          method: 'POST',
          body: JSON.stringify({ initialDir, title })
        });
        return res.cancelled || !res.path ? null : res.path;
      } catch (e) {
        toast.error((e as Error).message);
        return null;
      } finally {
        setPicking(false);
      }
    }
    return new Promise<string | null>((resolve) => {
      setModal({ initialDir, title, resolve });
    });
  }, [caps?.nativePicker, toast]);

  const openExplorer = useCallback(async (targetPath?: string) => {
    try {
      await api('/api/system/folders/open', { method: 'POST', body: JSON.stringify({ path: targetPath || '' }) });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [toast]);

  const dialogEl = modal && (
    <FolderPickerModal
      initialDir={modal.initialDir}
      title={modal.title}
      onSelect={(chosen) => { modal.resolve(chosen); setModal(null); }}
      onClose={() => { modal.resolve(null); setModal(null); }}
    />
  );

  return {
    nativePicker: Boolean(caps?.nativePicker),
    picking,
    pick,
    openExplorer,
    dialog: dialogEl
  };
}

/** Browser cartelle sul server (fallback quando l'Amministratore è collegato da LAN o non usa Windows). */
export function FolderPickerModal({
  initialDir = '',
  title = tr('Scegli una cartella'),
  onSelect,
  onClose
}: {
  initialDir?: string;
  title?: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}) {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const start = useLatest();
  const load = useCallback(async (dir: string) => {
    const isLast = start();
    setLoading(true);
    setErr('');
    try {
      const r = await api<DirectoryListing>(`/api/system/folders/browse?path=${encodeURIComponent(dir)}`);
      if (isLast()) setListing(r);
    } catch (e) {
      if (!isLast()) return;
      setErr((e as Error).message);
      if (dir) {
        try {
          const top = await api<DirectoryListing>('/api/system/folders/browse?path=');
          if (isLast()) setListing(top);
        } catch { /* errore già visibile */ }
      }
    } finally {
      if (isLast()) setLoading(false);
    }
  }, [start]);

  useEffect(() => {
    void load(initialDir);
  }, [initialDir, load]);

  const canChoose = Boolean(listing?.path);

  return (
    <Dialog
      onClose={onClose}
      aria-label={title}
      className="m-auto w-[min(560px,calc(100vw-2rem))] max-h-[85dvh] p-0 rounded-lg border border-line bg-white text-slate-900 shadow-xl overflow-hidden backdrop:bg-black/50"
    >
      <div className="flex flex-col max-h-[85dvh]">
        <div className="px-4 py-3 border-b border-line bg-head flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-brand" aria-hidden="true" /> {title}
          </h2>
          {listing?.parent !== null && listing?.parent !== undefined && (
            <Button size="xs" onClick={() => void load(listing.parent!)} icon={<ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />}>
              {tr('Su')}
            </Button>
          )}
        </div>

        <div className="p-3 border-b border-line bg-slate-50 text-xs flex flex-wrap items-center gap-1.5">
          {listing?.drives.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => void load(d)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-xs cursor-pointer ${listing.path.toLowerCase().startsWith(d.toLowerCase()) ? 'border-brand bg-sky-50 text-brand-strong font-semibold' : 'border-line bg-white text-slate-700 hover:bg-slate-100'}`}
            >
              <HardDrive className="w-3 h-3" aria-hidden="true" /> {d}
            </button>
          ))}
        </div>

        {listing?.path && (
          <div className="px-4 py-2 border-b border-line text-xs font-mono text-slate-700 break-all bg-white">
            {listing.path}
          </div>
        )}

        <div className="flex-1 min-h-48 max-h-80 overflow-y-auto scroll-box p-2">
          {err && <Notice tone="error" className="m-2">{err}</Notice>}
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> {tr('Lettura cartelle…')}
            </div>
          ) : !listing || listing.dirs.length === 0 ? (
            <p className="text-center text-xs text-muted py-10">{tr('Nessuna sottocartella trovata.')}</p>
          ) : (
            <ul className="divide-y divide-line">
              {listing.dirs.map((d) => (
                <li key={d.path}>
                  <button
                    type="button"
                    onClick={() => void load(d.path)}
                    className="w-full px-3 py-2 text-left text-xs flex items-center gap-2 rounded hover:bg-slate-100 cursor-pointer"
                  >
                    <Folder className={`w-4 h-4 shrink-0 ${d.restricted ? 'text-amber-600' : 'text-brand'}`} aria-hidden="true" />
                    <span className="flex-1 truncate font-medium text-slate-800">{d.name}</span>
                    {d.restricted && <span className="text-[11px] text-amber-800">{tr('Dati Wattly')}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="px-4 py-3 border-t border-line bg-head flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>{tr('Annulla')}</Button>
          <Button variant="primary" disabled={!canChoose} onClick={() => listing?.path && onSelect(listing.path)}>
            {tr('Usa questa cartella')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
