import { Download, FileSpreadsheet } from 'lucide-react';
import { Button, CardHeader, cardClass } from '../../components/ui';
import { useDownload } from '../../components/files/useDownload';
import { tr } from '../../i18n';

/** Importa ed esporta → Esporta: scarica clienti e pratiche visibili all'utente. */
export function ExportPage() {
  const download = useDownload();
  return (
    <div className={`${cardClass} max-w-2xl`}>
      <CardHeader icon={<FileSpreadsheet className="w-4 h-4 text-emerald-700" aria-hidden="true" />} title={tr('Scarica i dati')} info={tr('Contiene i clienti e le pratiche che puoi vedere.')} />
      <div className="p-4 flex flex-wrap gap-3">
        <Button onClick={() => download('/api/io/export/xlsx', 'wattly_export.xlsx')} variant="primary" icon={<FileSpreadsheet className="w-4 h-4" />}>{tr('Excel (.xlsx)')}</Button>
        <Button onClick={() => download('/api/io/export/csv', 'wattly_scadenze.csv')} icon={<Download className="w-4 h-4" />}>{tr('CSV')}</Button>
      </div>
    </div>
  );
}
