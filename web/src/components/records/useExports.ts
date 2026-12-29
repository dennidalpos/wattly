import { useDownload } from '../files/useDownload';

/** Scarica i clienti e le pratiche che l'utente può vedere. */
export function useExports() {
  const download = useDownload();
  return {
    excel: () => void download('/api/io/export/xlsx', 'wattly_export.xlsx'),
    csv: () => void download('/api/io/export/csv', 'wattly_scadenze.csv')
  };
}
