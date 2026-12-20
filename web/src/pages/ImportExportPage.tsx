import React, { useState } from 'react';
import { Database, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { api, apiDownloadBlob, can } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { TableImportPanel } from '../components/TableImportPanel';
import { tr } from '../i18n';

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
      <p className="text-xs text-slate-500">{tr('Scarica i tuoi dati in Excel o CSV. Le copie di sicurezza automatiche sono in Impostazioni → Copie di sicurezza.')}</p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
            {tr('Scarica i dati')}
          </h3>
          <p className="text-xs text-slate-600">
            {tr('Contiene i clienti e le pratiche che puoi vedere.')}
          </p>
          <div className="flex flex-wrap gap-3">
            <button onClick={() => apiDownloadBlob('/api/io/export/xlsx', {}, 'wattly_export.xlsx')} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer">
              <FileSpreadsheet className="w-4 h-4" /> {tr('Excel (.xlsx)')}
            </button>
            <button onClick={() => apiDownloadBlob('/api/io/export/csv', {}, 'wattly_scadenze.csv')} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-bold cursor-pointer">
              <Download className="w-4 h-4" /> {tr('CSV')}
            </button>
          </div>
        </div>

        <TableImportPanel />

        {(
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Upload className="w-5 h-5 text-sky-700" />
              {tr('Stati delle pratiche da un file del portale')}
            </h3>
            <p className="text-xs text-slate-600">
              {tr('Di solito non serve:')} <strong>{tr('Aggiorna dal portale')}</strong> {tr('lo fa da solo. Usalo solo con un "Report Contratti" in Excel scaricato a mano.')}
            </p>
            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-sky-800 hover:bg-sky-900 text-white text-xs font-bold cursor-pointer">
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
        )}

        {can(user, 'backup.manage') && (
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 md:col-span-2">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Database className="w-5 h-5 text-slate-700" />
              {tr('Copia del database')}
            </h3>
            <p className="text-xs text-slate-600">
              {tr('Scarica una copia completa del database (.db).')}
            </p>
            <button onClick={() => apiDownloadBlob('/api/io/backup/db', {}, 'wattly_backup.db')} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer">
              <Download className="w-4 h-4" /> {tr('Scarica la copia')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
