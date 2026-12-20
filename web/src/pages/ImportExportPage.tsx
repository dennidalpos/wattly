import React, { useState } from 'react';
import { Database, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { api, apiDownloadBlob, can } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { TableImportPanel } from '../components/TableImportPanel';
import { tr } from '../i18n';
import { Button, buttonClass, CardHeader, cardClass } from '../components/ui';

export function ImportExportPage() {
  const { user } = useAuth();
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
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className={cardClass}>
          <CardHeader icon={<FileSpreadsheet className="w-4 h-4 text-emerald-700" aria-hidden="true" />} title={tr('Scarica i dati')} info={tr('Contiene i clienti e le pratiche che puoi vedere.')} />
          <div className="p-4">
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => apiDownloadBlob('/api/io/export/xlsx', {}, 'wattly_export.xlsx')} variant="success">
                <FileSpreadsheet className="w-4 h-4" /> {tr('Excel (.xlsx)')}
              </Button>
              <Button onClick={() => apiDownloadBlob('/api/io/export/csv', {}, 'wattly_scadenze.csv')}>
                <Download className="w-4 h-4" /> {tr('CSV')}
              </Button>
            </div>
          </div>
        </div>

        <div className={cardClass}>
          <CardHeader
            icon={<Upload className="w-4 h-4 text-brand" aria-hidden="true" />}
            title={tr('Stati delle pratiche da un file del portale')}
            info={tr('Di solito ci pensa «Aggiorna dal portale». Serve solo con un «Report Contratti» in Excel scaricato a mano.')}
          />
          <div className="p-4 space-y-4">
            <label className={buttonClass('primary')}>
              <Upload className="w-4 h-4" />
              {importing ? tr('Elaborazione…') : tr('Scegli il file Excel')}
              <input type="file" accept=".xlsx" className="hidden" onChange={(e) => handleImportCrm(e.target.files?.[0])} />
            </label>
            {error && <div className="p-2.5 rounded bg-rose-50 text-rose-800 text-xs font-semibold">{error}</div>}
            {result && (
              <div className="p-3 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">
                {tr('Import completato: {{rows}} righe · {{updatedContracts}} pratiche aggiornate · {{createdContracts}} nuove · {{statusChanges}} cambi di stato.', { rows: result.rows, updatedContracts: result.updatedContracts, createdContracts: result.createdContracts, statusChanges: result.statusChanges })}
              </div>
            )}
          </div>
        </div>

        <TableImportPanel />

        {can(user, 'backup.manage') && (
          <div className={`${cardClass} md:col-span-2`}>
            <CardHeader icon={<Database className="w-4 h-4 text-slate-700" aria-hidden="true" />} title={tr('Copia del database')} info={tr('Le copie automatiche sono in Impostazioni → Copie di sicurezza.')} />
            <div className="p-4">
              <Button onClick={() => apiDownloadBlob('/api/io/backup/db', {}, 'wattly_backup.db')}>
                <Download className="w-4 h-4" /> {tr('Scarica la copia')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
