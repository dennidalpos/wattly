import { useMemo, useState } from 'react';
import { CheckCircle2, Download, Eye, FileArchive, FileStack, FileText, Trash2, Upload } from 'lucide-react';
import { localDayOf } from '@shared/local-day';
import { api } from '../../api/client';
import { categoryLabel, MEDIA_CATEGORIES, MediaPreview, useRemoveMedia } from '../../components/files/Attachments';
import { PdfComposerModal } from '../../components/files/PdfComposerModal';
import { AttachCteModal } from '../../components/files/AttachCteModal';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { Button, buttonClass, DataTable, DateText, Field, Select, useDataTable, useToast, type DataColumn, cardClass } from '../../components/ui';
import { useDownload } from '../../components/files/useDownload';
import { tr } from '../../i18n';

type Row = Record<string, any>;

/**
 * Scheda cliente → Allegati: tutti i file del cliente in un posto solo.
 * Gli stessi file compaiono anche accanto ai dati a cui si riferiscono (documento in Anagrafica, bollette nelle Forniture,
 * contratto firmato nelle Pratiche): qui si caricano gli altri e si sceglie a quale utenza o pratica collegarli.
 */
export function ClientMediaTab({ clientId, media, supplyPoints, contracts, suppliers, onChanged }: {
  clientId: number;
  media: Row[];
  supplyPoints: Row[];
  contracts: Row[];
  suppliers: Array<{ id: number; name: string }>;
  onChanged: () => Promise<void> | void;
}) {
  const toast = useToast();
  const download = useDownload();
  const [category, setCategory] = useState('ALTRO');
  const [catFilter, setCatFilter] = useState('');
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);
  const [showComposer, setShowComposer] = useState(false);
  const [showAttachCte, setShowAttachCte] = useState(false);

  const markSigned = async (m: Row) => {
    try {
      await api(`/api/media/${m.id}/mark-signed`, { method: 'POST', body: JSON.stringify({ keepCopy: true }) });
      toast.success(tr('Versione firmata creata (copia precompilata conservata in storico).'));
      await onChanged();
    } catch (e) {
      toast.error(tr('Operazione non riuscita: {{message}}', { message: (e as Error).message }));
    }
  };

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
  const removeMedia = useRemoveMedia(onChanged);
  const remove = (m: Row) => removeMedia(m, [
    ...supplyPoints.filter((sp) => sp.id === m.supplyPointId).map(spName),
    ...contracts.filter((c) => c.id === m.contractId).map(ctName)
  ]);
  const linkValue = (m: Row) => (m.supplyPointId ? `sp:${m.supplyPointId}` : m.contractId ? `ct:${m.contractId}` : '');

  const rows = useMemo(() => media.filter((m) => !catFilter || m.category === catFilter), [media, catFilter]);
  const columns: DataColumn<Row, 'category' | 'originalName' | 'link' | 'createdAt'>[] = [
    { key: 'category', label: tr('Tipo'), className: 'font-semibold text-slate-700 whitespace-nowrap', sortValue: (m) => categoryLabel(m.category), render: (m) => categoryLabel(m.category) },
    {
      key: 'originalName', label: tr('File'), required: true, primary: true, sortValue: (m) => m.originalName || '',
      render: (m) => <button type="button" onClick={() => setPreview(m)} className="text-left font-medium text-slate-900 hover:text-brand break-all cursor-pointer">{m.originalName}</button>
    },
    {
      key: 'link', label: tr('Collegato a'), sortValue: (m) => linkValue(m),
      render: (m) => (
        <Select value={linkValue(m)} onChange={(e) => void link(m, e.target.value)} aria-label={tr('Collega {{originalName}}', { originalName: m.originalName })} className="w-auto max-w-[16rem]">
          <option value="">{tr('Solo cliente')}</option>
          {supplyPoints.length > 0 && <optgroup label={tr('Forniture')}>{supplyPoints.map((sp) => <option key={sp.id} value={`sp:${sp.id}`}>{spName(sp)}</option>)}</optgroup>}
          {contracts.length > 0 && <optgroup label={tr('Pratiche')}>{contracts.map((c) => <option key={c.id} value={`ct:${c.id}`}>{ctName(c)}</option>)}</optgroup>}
        </Select>
      )
    },
    { key: 'createdAt', label: tr('Caricato'), className: 'whitespace-nowrap', sortValue: (m) => m.createdAt || '', render: (m) => <DateText value={localDayOf(String(m.createdAt || ''))} /> }
  ];
  const table = useDataTable({ rows, columns, rowKey: (m) => m.id, persistKey: 'client-media-v2', defaultSort: { key: 'createdAt', dir: 'desc' } });

  return (
    <div className="space-y-4">
      <div className={`${cardClass} p-4 flex flex-wrap items-end gap-3 text-xs`}>
        <Field label={tr('Tipo di documento')}><Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-auto ">
            {MEDIA_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>
        <label className={buttonClass('primary')}>
          <Upload className="w-4 h-4" aria-hidden="true" /> {uploading ? tr('Caricamento…') : tr('Carica file')}
          <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.bmp,.doc,.docx,.xlsx" className="sr-only" onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
        </label>
        <div className="flex-1" />
        <Select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label={tr('Mostra tipo')} className="w-auto">
          <option value="">{tr('Tutti i tipi')}</option>
          {MEDIA_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <ColumnPicker cols={table.cols} />
        <Button onClick={() => setShowAttachCte(true)} variant="secondary">
          <FileText className="w-4 h-4" aria-hidden="true" /> {tr('Allega CTE')}
        </Button>
        <Button onClick={() => setShowComposer(true)} variant="secondary" disabled={media.length === 0}>
          <FileStack className="w-4 h-4" aria-hidden="true" /> {tr('Crea PDF unico')}
        </Button>
        <Button onClick={() => download(`/api/media/client/${clientId}/bundle.zip`, `Fascicolo_${clientId}.zip`)}>
          <FileArchive className="w-4 h-4" aria-hidden="true" /> {tr('Scarica tutto (ZIP)')}
        </Button>
      </div>

      <div className={`${cardClass} overflow-hidden`}>
        <DataTable
          table={table}
          caption={tr('Allegati del cliente')}
          rowActions={(m) => (
            <span className="space-x-1 whitespace-nowrap">
              <Button onClick={() => setPreview(m)} aria-label={tr('Anteprima {{originalName}}', { originalName: m.originalName })} title={tr('Anteprima / Modifica')} size="xs"><Eye className="w-3.5 h-3.5" aria-hidden="true" /></Button>
              {(m.category === 'PDA_PRECOMPILATA' || m.category === 'CTE_PRECOMPILATA') && (
                <Button onClick={() => void markSigned(m)} aria-label={tr('Marca {{originalName}} come firmata', { originalName: m.originalName })} title={tr('Marca firmata')} size="xs"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" /></Button>
              )}
              <Button onClick={() => download(`/api/media/${m.id}/download`, m.originalName)} aria-label={tr('Scarica {{originalName}}', { originalName: m.originalName })} title={tr('Scarica')} size="xs"><Download className="w-3.5 h-3.5" aria-hidden="true" /></Button>
              <Button onClick={() => void remove(m)} aria-label={tr('Elimina {{originalName}}', { originalName: m.originalName })} title={tr('Elimina')} variant="dangerOutline" size="xs"><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /></Button>
            </span>
          )}
          empty={<div className="px-4 py-6 text-center text-muted">{tr('Nessun allegato.')}</div>}
        />
      </div>
      {preview && <MediaPreview item={preview} onChanged={onChanged} onClose={() => setPreview(null)} />}
      {showComposer && <PdfComposerModal clientId={clientId} media={media} contracts={contracts} onSaved={onChanged} onClose={() => setShowComposer(false)} />}
      {showAttachCte && <AttachCteModal clientId={clientId} suppliers={suppliers} onDone={onChanged} onClose={() => setShowAttachCte(false)} />}
    </div>
  );
}
