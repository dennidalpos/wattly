import React, { useMemo, useState } from 'react';
import { Download, Eye, FileArchive, Trash2, Upload } from 'lucide-react';
import { api, apiDownloadBlob } from '../../api/client';
import { categoryLabel, MEDIA_CATEGORIES, MediaPreview } from '../../components/Attachments';
import { useConfirm } from '../../components/ConfirmDialog';
import { DataTable, DateText, useDataTable, useToast, type DataColumn } from '../../components/ui';
import { tr } from '../../i18n';

type Row = Record<string, any>;

/**
 * Scheda cliente → Allegati: tutti i file del cliente in un posto solo.
 * Gli stessi file compaiono anche accanto ai dati a cui si riferiscono (documento in Anagrafica, bollette nelle Utenze,
 * contratto firmato nelle Pratiche): qui si caricano gli altri e si sceglie a quale utenza o pratica collegarli.
 */
export function ClientMediaTab({ clientId, media, supplyPoints, contracts, onChanged }: {
  clientId: number;
  media: Row[];
  supplyPoints: Row[];
  contracts: Row[];
  onChanged: () => Promise<void> | void;
}) {
  const confirm = useConfirm();
  const toast = useToast();
  const [category, setCategory] = useState('ALTRO');
  const [catFilter, setCatFilter] = useState('');
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);

  const upload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const count = fileList.length;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('clientId', String(clientId));
      fd.append('category', category);
      Array.from(fileList).forEach((f) => fd.append('files', f));
      await api('/api/media/upload', { method: 'POST', body: fd });
      toast.success(count === 1 ? tr('Allegato caricato.') : tr('{{n}} allegati caricati.', { n: count }));
      await onChanged();
    } catch (e) {
      toast.error(tr('Allegato non caricato: {{message}}', { message: (e as Error).message }));
    } finally {
      setUploading(false);
    }
  };

  const remove = async (m: Row) => {
    if (!(await confirm({ title: tr('Eliminare questo allegato?'), message: tr('"{{originalName}}" verrà eliminato.', { originalName: m.originalName }), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/media/${m.id}`, { method: 'DELETE' });
      toast.success(tr('Allegato eliminato.'));
      await onChanged();
    } catch (e) {
      toast.error(tr('Allegato non eliminato: {{message}}', { message: (e as Error).message }));
    }
  };

  /** Collega l'allegato a un'utenza o a una pratica ("" = nessuna). */
  const link = async (m: Row, value: string) => {
    const [kind, id] = value.split(':');
    const body = kind === 'sp' ? { supplyPointId: Number(id), contractId: null } : kind === 'ct' ? { contractId: Number(id) } : { supplyPointId: null, contractId: null };
    try {
      await api(`/api/media/${m.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      await onChanged();
    } catch (e) {
      toast.error(tr('Collegamento non salvato: {{message}}', { message: (e as Error).message }));
    }
  };
  const spName = (sp: Row) => `${sp.commodity === 'GAS' ? tr('Gas') : tr('Luce')} ${sp.code || tr('senza codice')}`;
  const ctName = (c: Row) => tr('Pratica {{supplierName}} {{commodity}}{{v}}', { supplierName: c.supplierName, commodity: tr(c.commodity), v: c.signDate ? ` (${String(c.signDate).slice(0, 4)})` : '' });
  const linkValue = (m: Row) => (m.supplyPointId ? `sp:${m.supplyPointId}` : m.contractId ? `ct:${m.contractId}` : '');

  const rows = useMemo(() => media.filter((m) => !catFilter || m.category === catFilter), [media, catFilter]);
  const columns: DataColumn<Row, 'category' | 'originalName' | 'link' | 'createdAt'>[] = [
    { key: 'category', label: tr('Tipo'), className: 'font-bold text-slate-700 whitespace-nowrap', sortValue: (m) => categoryLabel(m.category), render: (m) => categoryLabel(m.category) },
    {
      key: 'originalName', label: tr('File'), primary: true, sortValue: (m) => m.originalName || '',
      render: (m) => <button type="button" onClick={() => setPreview(m)} className="text-left font-semibold text-slate-900 hover:text-sky-800 break-all cursor-pointer">{m.originalName}</button>
    },
    {
      key: 'link', label: tr('Collegato a'), sortValue: (m) => linkValue(m),
      render: (m) => (
        <select value={linkValue(m)} onChange={(e) => void link(m, e.target.value)} aria-label={tr('Collega {{originalName}}', { originalName: m.originalName })} className="max-w-[16rem] border border-slate-300 rounded px-1.5 py-1 bg-white">
          <option value="">{tr('— Solo cliente —')}</option>
          {supplyPoints.length > 0 && <optgroup label={tr('Utenze')}>{supplyPoints.map((sp) => <option key={sp.id} value={`sp:${sp.id}`}>{spName(sp)}</option>)}</optgroup>}
          {contracts.length > 0 && <optgroup label={tr('Pratiche')}>{contracts.map((c) => <option key={c.id} value={`ct:${c.id}`}>{ctName(c)}</option>)}</optgroup>}
        </select>
      )
    },
    { key: 'createdAt', label: tr('Caricato'), className: 'whitespace-nowrap', sortValue: (m) => m.createdAt || '', render: (m) => <DateText value={String(m.createdAt || '').slice(0, 10)} /> }
  ];
  const table = useDataTable({ rows, columns, rowKey: (m) => m.id, sortPersistKey: 'client-media-v2', defaultSort: { key: 'createdAt', dir: 'desc' } });

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-end gap-3 text-xs">
        <label className="font-bold text-slate-600">{tr('Tipo di documento')}
          <select value={category} onChange={(e) => setCategory(e.target.value)} className="mt-1 block border border-slate-300 rounded-lg px-2.5 py-2 font-normal">
            {MEDIA_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
        <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 text-white font-bold cursor-pointer focus-within:ring-2 focus-within:ring-sky-400">
          <Upload className="w-4 h-4" aria-hidden="true" /> {uploading ? tr('Caricamento…') : tr('Carica file')}
          <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.bmp,.doc,.docx,.xlsx" className="sr-only" onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
        </label>
        <div className="flex-1" />
        <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label={tr('Mostra tipo')} className="border border-slate-300 rounded-lg px-2.5 py-2 bg-white">
          <option value="">{tr('Tutti i tipi')}</option>
          {MEDIA_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        <button type="button" onClick={() => apiDownloadBlob(`/api/media/client/${clientId}/bundle.zip`, {}, `Fascicolo_${clientId}.zip`)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-bold text-slate-700 cursor-pointer">
          <FileArchive className="w-4 h-4" aria-hidden="true" /> {tr('Scarica tutto (ZIP)')}
        </button>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <DataTable
          table={table}
          caption={tr('Allegati del cliente')}
          rowActions={(m) => (
            <span className="space-x-1 whitespace-nowrap">
              <button type="button" onClick={() => setPreview(m)} aria-label={tr('Anteprima {{originalName}}', { originalName: m.originalName })} title={tr('Anteprima')} className="inline-flex items-center px-2 py-1 rounded border border-slate-300 hover:bg-slate-100 cursor-pointer"><Eye className="w-3.5 h-3.5" aria-hidden="true" /></button>
              <button type="button" onClick={() => apiDownloadBlob(`/api/media/${m.id}/download`, {}, m.originalName)} aria-label={tr('Scarica {{originalName}}', { originalName: m.originalName })} title={tr('Scarica')} className="inline-flex items-center px-2 py-1 rounded border border-slate-300 hover:bg-slate-100 cursor-pointer"><Download className="w-3.5 h-3.5" aria-hidden="true" /></button>
              <button type="button" onClick={() => void remove(m)} aria-label={tr('Elimina {{originalName}}', { originalName: m.originalName })} title={tr('Elimina')} className="inline-flex items-center px-2 py-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /></button>
            </span>
          )}
          empty={<div className="px-4 py-6 text-center text-slate-400">{tr('Nessun allegato.')}</div>}
        />
      </div>
      {preview && <MediaPreview item={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
