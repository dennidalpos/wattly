import { useState } from 'react';
import { Upload } from 'lucide-react';
import { api } from '../../api/client';
import { Notice, buttonClass, CardHeader, cardClass } from '../../components/ui';
import { tr } from '../../i18n';

/** Importa ed esporta → Aggiorna stati da file: aggiorna gli stati delle pratiche da un report del portale scaricato a mano. */
export function ImportStatusPage() {
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{ rows: number; updatedContracts: number; createdContracts: number; statusChanges: number } | null>(null);
  const [error, setError] = useState('');

  const handleImportCrm = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    setError('');
    setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api<{ rows: number; updatedContracts: number; createdContracts: number; statusChanges: number }>('/api/io/import/portal-export', {
        method: 'POST',
        body: fd
      });
      setResult(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className={`${cardClass} max-w-2xl`}>
      <CardHeader
        title={tr('Stati delle pratiche da un file del portale')}
        info={tr('Di solito ci pensa l\'aggiornamento del portale. Serve solo con un «Report Contratti» in Excel scaricato a mano.')}
      />
      <div className="p-4 space-y-4">
        <label className={buttonClass('primary')}>
          <Upload className="w-4 h-4" />
          {importing ? tr('Elaborazione…') : tr('Scegli il file Excel')}
          <input type="file" accept=".xlsx" className="hidden" onChange={(e) => handleImportCrm(e.target.files?.[0])} />
        </label>
        {error && <Notice tone="error">{error}</Notice>}
        {result && (
          <Notice tone="success" role="status">
            {tr('Import completato: {{rows}} righe · {{updatedContracts}} pratiche aggiornate · {{createdContracts}} nuove · {{statusChanges}} cambi di stato.', { rows: result.rows, updatedContracts: result.updatedContracts, createdContracts: result.createdContracts, statusChanges: result.statusChanges })}
          </Notice>
        )}
      </div>
    </div>
  );
}
