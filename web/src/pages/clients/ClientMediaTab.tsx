import { useMemo, useState } from 'react';
import { Download, Eye, FileArchive, FileSignature, FileStack, FileText, Pencil, Trash2, Upload } from 'lucide-react';
import { localDayOf } from '@shared/local-day';
import { isPendingSignatureMedia } from '@shared/media-naming';
import { api } from '../../api/client';
import { categoryLabel, MEDIA_CATEGORIES, MediaPreview, useOpenMedia, useRemoveMedia } from '../../components/files/Attachments';
import { ClassifyUploadModal, DocumentClassifyFields } from '../../components/files/ClassifyUploadModal';
import { ReplaceSignedModal } from '../../components/files/ReplaceSignedModal';
import { PdfComposerModal } from '../../components/files/PdfComposerModal';
import { AttachCteModal } from '../../components/files/AttachCteModal';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { Button, buttonClass, DataTable, DateText, Select, useDataTable, useToast, type DataColumn, cardClass } from '../../components/ui';
import { useDownload } from '../../components/files/useDownload';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { runEach } from '../../lib/bulk';
import { tr } from '../../i18n';

type Row = Record<string, any>;

/**
 * Scheda cliente → Allegati: tutti i file del cliente in un posto solo.
 * Prima del caricamento va scelta la classificazione obbligatoria; opzionalmente si aggiunge testo libero
 * e si può rinominare/riclassificare anche un allegato già presente.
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
  const confirm = useConfirm();
  const download = useDownload();
  const [category, setCategory] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);
  const openPreview = useOpenMedia(preview, setPreview);
  const [renaming, setRenaming] = useState<Row | null>(null);
  const [replacing, setReplacing] = useState<Row | null>(null);
  const [showComposer, setShowComposer] = useState(false);
  const [showAttachCte, setShowAttachCte] = useState(false);

  const upload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    if (!category) {
      toast.error(tr('Scegli prima il tipo di documento dal menu a tendina.'));
      return;
    }
    const count = fileList.length;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('clientId', String(clientId));
      fd.append('category', category);
      fd.append('customLabel', customLabel);
      fd.append('renameStandard', '1');
      fd.append('autoReplacePending', '1');
      if (issueDate) fd.append('issueDate', issueDate);
      if (expiryDate) fd.append('expiryDate', expiryDate);
      Array.from(fileList).forEach((f) => fd.append('files', f));
      const res = await api<{ replaced?: string[] }>('/api/media/upload', { method: 'POST', body: fd });
      setCustomLabel('');
      setIssueDate('');
      setExpiryDate('');
      const replacedCount = res.replaced?.length || 0;
      toast.success(
        replacedCount > 0
          ? tr('Documento firmato caricato (sostituito {{n}} in attesa di firma).', { n: replacedCount })
          : count === 1 ? tr('Allegato classificato e caricato.') : tr('{{n}} allegati classificati e caricati.', { n: count })
      );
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
    const body = kind === 'sp' ? { supplyPointId: Number(id), contractId: null } : kind === 'ct' ? { contractId: Number(id), supplyPointId: null } : { supplyPointId: null, contractId: null };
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
  /** Elimina più allegati scelti con le caselle, con una sola conferma. */
  const removeMany = async (list: Row[], clear: () => void) => {
    const message = [
      tr('Verranno tolti dalla scheda del cliente. I file restano sul server, nella cartella degli allegati eliminati.'),
      list.slice(0, 8).map((m) => `• ${m.originalName}`).join('\n') + (list.length > 8 ? `\n${tr('e altri {{n}}', { n: list.length - 8 })}` : '')
    ].join('\n');
    if (!(await confirm({ title: list.length === 1 ? tr('Eliminare questo allegato?') : tr('Eliminare {{n}} allegati?', { n: list.length }), message, confirmLabel: tr('Elimina'), danger: true }))) return;
    const r = await runEach(list, (m) => api(`/api/media/${m.id}`, { method: 'DELETE' }), (m) => String(m.originalName));
    if (r.ok) toast.success(r.ok === 1 ? tr('Allegato eliminato.') : tr('{{n}} allegati eliminati.', { n: r.ok }));
    if (r.failed.length) toast.error(tr('Non eliminati: {{list}}', { list: r.failed.map((f) => `${f.name} (${f.message})`).join('; ') }));
    clear();
    await onChanged();
  };
  const linkValue = (m: Row) => (m.supplyPointId ? `sp:${m.supplyPointId}` : m.contractId ? `ct:${m.contractId}` : '');

  const rows = useMemo(() => media.filter((m) => !catFilter || m.category === catFilter), [media, catFilter]);
  const columns: DataColumn<Row, 'category' | 'originalName' | 'link' | 'issueDate' | 'expiryDate' | 'createdAt'>[] = [
    {
      key: 'category', label: tr('Tipo'), className: 'font-semibold text-slate-700 whitespace-nowrap', sortValue: (m) => categoryLabel(m.category),
      render: (m) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <span>{categoryLabel(m.category)}</span>
          {isPendingSignatureMedia(m) && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold">{tr('Da firmare')}</span>
          )}
        </span>
      )
    },
    {
      key: 'originalName', label: tr('File'), required: true, primary: true, sortValue: (m) => m.originalName || '',
      render: (m) => <button type="button" onClick={() => openPreview(m)} className="text-left font-medium text-slate-900 hover:text-brand break-all cursor-pointer">{m.originalName}</button>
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
    { key: 'issueDate', label: tr('Rilasciato il'), className: 'whitespace-nowrap', sortValue: (m) => m.issueDate || '', render: (m) => <DateText value={m.issueDate} /> },
    { key: 'expiryDate', label: tr('Scade il'), className: 'whitespace-nowrap', sortValue: (m) => m.expiryDate || '', render: (m) => <DateText value={m.expiryDate} relative warnDays={30} /> },
    { key: 'createdAt', label: tr('Caricato'), className: 'whitespace-nowrap', sortValue: (m) => m.createdAt || '', render: (m) => <DateText value={localDayOf(String(m.createdAt || ''))} /> }
  ];
  const table = useDataTable({ rows, columns, rowKey: (m) => m.id, persistKey: 'client-media-v2', defaultSort: { key: 'createdAt', dir: 'desc' } });

  return (
    <div className="space-y-4">
      <div className={`${cardClass} p-4 space-y-3 text-xs`}>
        <DocumentClassifyFields
          category={category}
          onCategoryChange={setCategory}
          customLabel={customLabel}
          onCustomLabelChange={setCustomLabel}
          issueDate={issueDate}
          onIssueDateChange={setIssueDate}
          expiryDate={expiryDate}
          onExpiryDateChange={setExpiryDate}
          compact
        />
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <label
            className={`${buttonClass(category ? 'primary' : 'secondary')} ${!category ? 'opacity-60 cursor-not-allowed' : ''}`}
            aria-disabled={!category}
          >
            <Upload className="w-4 h-4" aria-hidden="true" /> {uploading ? tr('Caricamento…') : tr('Carica file')}
            <input
              type="file"
              multiple
              disabled={!category || uploading}
              accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.bmp,.doc,.docx,.xlsx"
              className="sr-only"
              onChange={(e) => { void upload(e.target.files); e.target.value = ''; }}
            />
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
      </div>

      <div className={`${cardClass} overflow-clip`}>
        <DataTable
          table={table}
          caption={tr('Allegati del cliente')}
          bulkActions={(rows, clear) => (
            <Button size="sm" variant="dangerOutline" onClick={() => void removeMany(rows, clear)}><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Elimina')}</Button>
          )}
          rowActions={(m) => (
            <span className="space-x-1 whitespace-nowrap">
              <Button onClick={() => openPreview(m)} aria-label={tr('Anteprima {{originalName}}', { originalName: m.originalName })} title={tr('Anteprima / Modifica')} size="xs"><Eye className="w-3.5 h-3.5" aria-hidden="true" /></Button>
              <Button onClick={() => setRenaming(m)} aria-label={tr('Rinomina {{originalName}}', { originalName: m.originalName })} title={tr('Rinomina / Riclassifica')} size="xs"><Pencil className="w-3.5 h-3.5" aria-hidden="true" /></Button>
              {isPendingSignatureMedia(m) && (
                <Button onClick={() => setReplacing(m)} aria-label={tr('Importa firmato per {{originalName}}', { originalName: m.originalName })} title={tr('Importa firmato (sostituisce bozza)')} size="xs">
                  <FileSignature className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  <span className="max-xl:hidden">{tr('Importa firmato')}</span>
                </Button>
              )}
              <Button onClick={() => download(`/api/media/${m.id}/download`, m.originalName)} aria-label={tr('Scarica {{originalName}}', { originalName: m.originalName })} title={tr('Scarica')} size="xs"><Download className="w-3.5 h-3.5" aria-hidden="true" /></Button>
              <Button onClick={() => void remove(m)} aria-label={tr('Elimina {{originalName}}', { originalName: m.originalName })} title={tr('Elimina')} variant="dangerOutline" size="xs"><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /></Button>
            </span>
          )}
          empty={<div className="px-4 py-6 text-center text-muted">{tr('Nessun allegato.')}</div>}
        />
      </div>
      {preview && <MediaPreview item={preview} items={table.rows} onSelect={setPreview} onChanged={onChanged} onClose={() => setPreview(null)} />}
      {renaming && (
        <ClassifyUploadModal
          mode="rename"
          clientId={clientId}
          item={renaming}
          onDone={onChanged}
          onClose={() => setRenaming(null)}
        />
      )}
      {replacing && <ReplaceSignedModal item={replacing} onDone={onChanged} onClose={() => setReplacing(null)} />}
      {showComposer && <PdfComposerModal clientId={clientId} media={media} contracts={contracts} onSaved={onChanged} onClose={() => setShowComposer(false)} />}
      {showAttachCte && <AttachCteModal clientId={clientId} suppliers={suppliers} onDone={onChanged} onClose={() => setShowAttachCte(false)} />}
    </div>
  );
}
