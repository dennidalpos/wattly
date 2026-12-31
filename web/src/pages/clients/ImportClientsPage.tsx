import { TableImportPanel } from '../../components/records/TableImportPanel';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { PageHeader } from '../../components/ui';
import { tr } from '../../i18n';

/** Pagina dedicata all'importazione dei clienti (da modello Excel Wattly o da qualsiasi Excel/CSV). */
export function ImportClientsPage() {
  return (
    <div className="space-y-4 max-w-5xl">
      <Breadcrumbs fallbackBack={{ path: '/clienti', label: tr('Clienti') }} currentLabel={tr('Importa clienti')} />
      <PageHeader
        title={tr('Importa clienti')}
        info={tr('Carica un file Excel o CSV per creare o aggiornare clienti, forniture e pratiche.')}
      />
      <TableImportPanel />
    </div>
  );
}
