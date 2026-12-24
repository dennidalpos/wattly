import { useCallback } from 'react';
import { apiDownloadBlob } from '../../api/client';
import { tr } from '../../i18n';
import { useToast } from '../ui';

/** Scarica un file del gestionale; se non riesce lo dice con una notifica. */
export function useDownload(): (url: string, name: string) => Promise<void> {
  const toast = useToast();
  return useCallback(async (url, name) => {
    try { await apiDownloadBlob(url, {}, name); } catch (e) { toast.error(tr('«{{name}}» non scaricato: {{message}}', { name, message: (e as Error).message })); }
  }, [toast]);
}
