import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { TableImportPanel } from '../components/records/TableImportPanel';
import { PageHeader } from '../components/ui';
import { tr } from '../i18n';

/** Pagina dedicata all'importazione dei clienti (da modello Excel Wattly o da qualsiasi Excel/CSV). */
export function ImportClientsPage() {
  return (
    <div className="space-y-4 max-w-5xl">
      <div className="space-y-2">
        <Link to="/clienti" className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 tap-link">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          {tr('Torna ai clienti')}
        </Link>
        <PageHeader
          title={tr('Importa clienti')}
          subtitle={tr('Carica un file Excel o CSV per creare o aggiornare clienti, forniture e pratiche.')}
        />
      </div>
      <TableImportPanel />
    </div>
  );
}
