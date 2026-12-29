import { Download, FileSpreadsheet } from 'lucide-react';
import { Button, CardHeader, cardClass } from '../../components/ui';
import { useExports } from '../../components/records/useExports';
import { tr } from '../../i18n';

/** Impostazioni → Dati → Esporta: scarica clienti e pratiche visibili all'utente. */
export function ExportPage() {
  const { excel, csv } = useExports();
  return (
    <div className={`${cardClass} max-w-2xl`}>
      <CardHeader title={tr('Scarica i dati')} info={tr('Contiene i clienti e le pratiche che puoi vedere.')} />
      <div className="p-4 flex flex-wrap gap-3">
        <Button onClick={excel} variant="primary" icon={<FileSpreadsheet className="w-4 h-4" />}>{tr('Excel (.xlsx)')}</Button>
        <Button onClick={csv} icon={<Download className="w-4 h-4" />}>{tr('CSV')}</Button>
      </div>
    </div>
  );
}
