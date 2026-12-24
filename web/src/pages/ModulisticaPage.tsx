import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, Download, ExternalLink, FileSpreadsheet, FileText, RotateCcw,
  Trash2, Upload, XCircle
} from 'lucide-react';
import { api, can } from '../api/client';
import { useRememberedFilter } from '../context/PreferencesContext';
import { useAuth } from '../context/AuthContext';
import { ColumnPicker } from '../components/ui/ColumnPicker';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { canPreview, FilePreview } from '../components/files/FilePreview';
import { OriginTag } from '../context/ScopeContext';
import { SupplierLogo } from '../components/suppliers/SupplierLogo';
import { Button, buttonClass, DataTable, DateText, EmptyState, Field, Input, LoadError, SearchInput, Select, SidePanel, Stat, StatRow, useDataTable, useFormSnapshot, useToast, type DataColumn, cardClass } from '../components/ui';
import { fmtDateTime, fmtDayOf } from '../lib/format';
import { useDownload } from '../components/files/useDownload';
import { tr } from '../i18n';

type ModCol = 'supplierLabel' | 'category' | 'fileName' | 'updatedDate' | 'origin' | 'sizeKb' | 'expiryDate' | 'offerStatus' | 'actions';
interface ModulisticaItem {
  id: number;
  supplierLabel: string;
  supplierSlug: string | null;
  folderPath: string;
  fileName: string;
  category: string;
  fileType: string | null;
  sizeKb: number;
  updatedDate: string | null;
  createdDate: string | null;
  expiryDate: string | null;
  offerStatus: 'VALIDA' | 'IN_SCADENZA' | 'SCADUTA' | 'ND';
  /** Il file è salvato nel gestionale (si apre e si scarica da qui). */
  isLocal: boolean;
  hasThumb: boolean;
  boxUrl: string | null;
  fromPortal: boolean;
  origin: string | null;
  syncedAt: string;
}

interface ModulisticaResponse {
  items: ModulisticaItem[];
  suppliers?: SupplierOption[];
  summary: {
    total: number;
    valid: number;
    expiring30: number;
    expired: number;
    bySupplier: Array<{ supplierLabel: string; supplierSlug: string | null; total: number; expired: number; expiring30: number }>;
  };
  lastUpdate: string | null;
}

/** Prima pagina in piccolo, chiesta solo quando la riga si vede; senza miniatura l'icona del tipo di file. */
function Thumb({ it }: { it: ModulisticaItem }) {
  const [broken, setBroken] = useState(false);
  const Icon = /^(XLS|CSV)/i.test(it.fileType || '') ? FileSpreadsheet : FileText;
  return (
    <span className="shrink-0 w-11 h-14 rounded border border-line bg-white overflow-hidden flex items-center justify-center">
      {it.hasThumb && !broken
        ? <img src={`/api/modulistica/${it.id}/thumb?v=${encodeURIComponent(`${it.sizeKb}-${it.updatedDate || ''}`)}`} alt="" loading="lazy" onError={() => setBroken(true)} className="w-full h-full object-cover object-top" />
        : <Icon className="w-5 h-5 text-muted" aria-hidden="true" />}
    </span>
  );
}

const CATEGORIES = [
  { value: '', label: tr('Tutte le categorie') },
  { value: 'CTE', label: tr('CTE e offerte') },
  { value: 'PDA', label: tr('PDA / Contratti') },
  { value: 'VADEMECUM', label: tr('Vademecum / Zone / REMI') },
  { value: 'QUALITY_CALL', label: tr('Quality Call') },
  { value: 'MODULISTICA', label: tr('Modulistica aggiuntiva, IVA, GDPR') },
  { value: 'PIANO_PROVVIGIONALE', label: tr('Piani provvigionali') },
  { value: 'ESEMPI', label: tr('Esempi di compilazione') },
  { value: 'ALTRO', label: tr('Altro') }
];

/** Fornitore per filtro e caricamento: dal catalogo fornitori e dai documenti già in archivio (D13, nessun elenco fisso). */
interface SupplierOption { slug: string; label: string }

const GENERAL_SLUG = 'generale';

export function ModulisticaPage() {
  const confirm = useConfirm();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [data, setData] = useState<ModulisticaResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [supplierSlug, setSupplierSlug] = useRememberedFilter('modulistica.supplier', searchParams.get('supplier'));
  const [category, setCategory] = useRememberedFilter('modulistica.category');
  const [statusFilter, setStatusFilter] = useRememberedFilter('modulistica.status');
  const [fileTypeFilter, setFileTypeFilter] = useRememberedFilter('modulistica.fileType');
  const [q, setQ] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const [preview, setPreview] = useState<ModulisticaItem | null>(null);
  const [upSupplierSlug, setUpSupplierSlug] = useState(GENERAL_SLUG);
  const [catalog, setCatalog] = useState<SupplierOption[]>([]);

  useEffect(() => {
    api<{ suppliers: Array<{ slug: string; name: string; active?: boolean | number }> }>('/api/suppliers')
      .then((r) => setCatalog(r.suppliers.filter((s) => s.slug && s.active !== false && s.active !== 0).map((s) => ({ slug: s.slug.toLowerCase(), label: s.name }))))
      .catch(() => setCatalog([]));
  }, []);
  const [upCategory, setUpCategory] = useState('CTE');
  const [upExpiry, setUpExpiry] = useState('');
  const [uploading, setUploading] = useState(false);
  // 5S.4: caricamento aperto con fornitore, categoria o scadenza già scelti e file non ancora caricato
  const upSnap = useFormSnapshot('modulistica-upload', { upSupplierSlug, upCategory, upExpiry }, { enabled: showUpload });
  const toast = useToast();
  const download = useDownload();
  // Le scelte restano pronte per il documento successivo: chiudere il pannello non perde nulla
  const closeUpload = () => setShowUpload(false);

  /** Ultima ricerca chiesta: le risposte più vecchie si scartano. */
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const qs = new URLSearchParams();
    if (supplierSlug) qs.set('supplierSlug', supplierSlug);
    if (category) qs.set('category', category);
    if (statusFilter) qs.set('status', statusFilter);
    if (fileTypeFilter) qs.set('fileType', fileTypeFilter);
    if (q.trim()) qs.set('q', q.trim());
    try {
      const res = await api<ModulisticaResponse>(`/api/modulistica?${qs.toString()}`);
      if (seq !== loadSeq.current) return;
      setData(res);
      setLoadError('');
    } catch (e) {
      if (seq === loadSeq.current) setLoadError((e as Error).message);
    }
  }, [supplierSlug, category, statusFilter, fileTypeFilter, q]);

  useEffect(() => {
    void load();
  }, [supplierSlug, category, statusFilter, fileTypeFilter]); // eslint-disable-line react-hooks/exhaustive-deps -- il testo si cerca con «Cerca», non a ogni lettera

  /** Catalogo + fornitori trovati nei documenti (es. scaricati dal portale), senza doppioni, in ordine alfabetico. */
  const supplierOptions = useMemo(() => {
    const map = new Map<string, SupplierOption>();
    for (const s of catalog) map.set(s.slug, s);
    for (const s of data?.suppliers || []) if (!map.has(s.slug)) map.set(s.slug, s);
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, 'it'));
  }, [catalog, data?.suppliers]);

  const fileTypes = useMemo(() => {
    const s = new Set<string>();
    for (const it of data?.items || []) if (it.fileType) s.add(it.fileType.toUpperCase());
    return Array.from(s).sort();
  }, [data?.items]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void load();
  };

  const handleUploadDoc = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    try {
      const sup = supplierOptions.find((s) => s.slug === upSupplierSlug);
      const fd = new FormData();
      fd.append('supplierSlug', sup ? upSupplierSlug : GENERAL_SLUG);
      fd.append('supplierLabel', sup?.label || 'Generale');
      fd.append('category', upCategory);
      if (upExpiry) fd.append('expiryDate', upExpiry);
      fd.append('file', file);
      await api('/api/modulistica/upload', { method: 'POST', body: fd });
      toast.success(tr('Documento "{{name}}" caricato nell\'archivio interno.', { name: file.name }));
      setUpExpiry('');
      // Fornitore e categoria restano scelti per il documento successivo: non sono modifiche da salvare
      upSnap.markSaved({ upSupplierSlug, upCategory, upExpiry: '' });
      setShowUpload(false);
      await load();
    } catch (e) {
      toast.error(tr('Documento non caricato: {{message}}', { message: (e as Error).message }));
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = useCallback(async (it: ModulisticaItem) => {
    if (!(await confirm(tr('Eliminare "{{fileName}}" dall\'archivio interno?', { fileName: it.fileName })))) return;
    try {
      await api(`/api/modulistica/${it.id}`, { method: 'DELETE' });
      toast.success(tr('Documento "{{fileName}}" rimosso.', { fileName: it.fileName }));
      await load();
    } catch (e) {
      toast.error(tr('Documento non rimosso: {{message}}', { message: (e as Error).message }));
    }
  }, [confirm, toast, load]);

  const canManage = can(user, 'modulistica.manage');
  const resetFilters = () => { setSupplierSlug(''); setCategory(''); setStatusFilter(''); setFileTypeFilter(''); setQ(''); };

  // Tabella unica (lotto v13): chiave 'modulistica' mantenuta (anche la colonna Azioni, già nelle preferenze salvate)
  const columns = useMemo<DataColumn<ModulisticaItem, ModCol>[]>(() => [
    { key: 'supplierLabel', label: tr('Fornitore'), className: 'font-semibold text-slate-800 whitespace-nowrap', sortValue: (it) => it.supplierLabel, render: (it) => <span className="inline-flex items-center gap-2"><SupplierLogo slug={it.supplierSlug} name={it.supplierLabel} />{it.supplierLabel}</span> },
    { key: 'category', label: tr('Categoria'), className: 'whitespace-nowrap', sortValue: (it) => it.category, render: (it) => it.category },
    {
      key: 'fileName', label: tr('Documento'), required: true, primary: true, sortValue: (it) => it.fileName,
      render: (it) => {
        const opens = it.isLocal && canPreview(it.fileName);
        const body = (
          <>
            <Thumb it={it} />
            <span className="min-w-0 md:min-w-44">
              <span className={`block font-medium wrap-anywhere ${opens ? 'text-brand-strong group-hover:underline' : 'text-slate-900'}`}>{it.fileName}</span>
              <span className="block text-xs text-muted">{it.folderPath || tr('Archivio')} · {it.fileType || 'FILE'}</span>
            </span>
          </>
        );
        return opens
          ? <button type="button" onClick={() => setPreview(it)} aria-label={tr('Apri {{originalName}}', { originalName: it.fileName })} className="group flex items-center gap-3 text-left cursor-pointer">{body}</button>
          : <span className="flex items-center gap-3">{body}</span>;
      }
    },
    { key: 'updatedDate', label: tr('Data documento'), className: 'whitespace-nowrap', sortValue: (it) => it.updatedDate || '', render: (it) => <DateText value={it.updatedDate} /> },
    { key: 'origin', label: tr('Origine'), className: 'md:max-w-32', sortValue: (it) => (it.fromPortal ? 0 : 1), render: (it) => <><div>{it.fromPortal ? tr('Portale agenzia') : tr('Archivio interno')}</div><OriginTag origin={it.origin} /><div className="text-xs text-muted">{it.fromPortal ? tr('sincronizzato il {{date}}', { date: fmtDayOf(it.syncedAt) }) : tr('caricato il {{date}}', { date: fmtDayOf(it.syncedAt) })}</div></> },
    { key: 'sizeKb', label: tr('Dim.'), align: 'right', className: 'font-mono text-slate-600 whitespace-nowrap', sortValue: (it) => it.sizeKb, render: (it) => tr('{{sizeKb}} KB', { sizeKb: it.sizeKb }) },
    { key: 'expiryDate', label: tr('Scadenza'), className: 'whitespace-nowrap', sortValue: (it) => it.expiryDate || '9999-12-31', render: (it) => <DateText value={it.expiryDate} relative warnDays={30} /> },
    {
      key: 'offerStatus', label: tr('Stato'), className: 'whitespace-nowrap', sortValue: (it) => it.offerStatus,
      render: (it) => (
        <>
          {it.offerStatus === 'VALIDA' && <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold"><CheckCircle2 className="w-3 h-3" /> {tr('Valida')}</span>}
          {it.offerStatus === 'IN_SCADENZA' && <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold"><AlertTriangle className="w-3 h-3" /> {tr('In scadenza')}</span>}
          {it.offerStatus === 'SCADUTA' && <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-semibold"><XCircle className="w-3 h-3" /> {tr('Scaduta')}</span>}
          {it.offerStatus === 'ND' && <span className="text-muted">—</span>}
        </>
      )
    },
    {
      key: 'actions', label: tr('Azioni'), required: true, align: 'right', className: 'whitespace-nowrap space-x-1',
      render: (it) => (
        <>
          {it.isLocal && (
            <Button onClick={() => download(`/api/modulistica/${it.id}/download`, it.fileName)} size="xs">
              <Download className="w-3.5 h-3.5" /> {tr('Scarica')}
            </Button>
          )}
          {it.boxUrl && (
            <a href={it.boxUrl} target="_blank" rel="noreferrer" title={tr('Originale sul web')} aria-label={tr('Originale sul web')} className={buttonClass('secondary', 'xs')}>
              <ExternalLink className="w-3.5 h-3.5" /> {tr('Originale')}
            </a>
          )}
          {canManage && (
            <Button onClick={() => handleDelete(it)} variant="dangerOutline" size="xs" title={tr('Elimina documento')} aria-label={tr('Elimina {{fileName}}', { fileName: it.fileName })}>
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          )}
        </>
      )
    }
  ], [canManage, handleDelete, download]);
  const table = useDataTable({ rows: data?.items || [], columns, rowKey: (it) => it.id, persistKey: 'modulistica', defaultSort: { key: 'supplierLabel' } });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-muted">
            {data?.lastUpdate && tr('Aggiornato al {{v}}', { v: fmtDateTime(data.lastUpdate) })}
          </p>
        </div>

        {canManage && (
          <Button
            onClick={() => { upSnap.markSaved(); setShowUpload(true); }}
            variant="primary"
          >
            <Upload className="w-4 h-4" />
            {tr('Carica documento o CTE')}
          </Button>
        )}
      </div>

      <SidePanel open={showUpload && canManage} title={tr('Carica un documento')} subtitle={tr('Scegli di chi è e che cos\'è, poi il file: si carica subito.')} onClose={closeUpload}>
        <div className="space-y-3">
          <div>
            <Field label={tr('Fornitore')}>
            <Select value={upSupplierSlug} onChange={(e) => setUpSupplierSlug(e.target.value)}>
              <option value={GENERAL_SLUG}>{tr('Generale (nessun fornitore)')}</option>
              {supplierOptions.filter((s) => s.slug !== GENERAL_SLUG).map((s) => <option key={s.slug} value={s.slug}>{s.label}</option>)}
            </Select>
            </Field>
            {catalog.length === 0 && (
              <p className="mt-1 text-xs text-muted">{tr('Catalogo fornitori vuoto: aggiungili in')} <Link to="/mandati/mandati" className="font-semibold text-brand underline">{tr('Mandati e portali')}</Link>.</p>
            )}
          </div>
          <Field label={tr('Categoria')}>
            <Select value={upCategory} onChange={(e) => setUpCategory(e.target.value)}>
              {CATEGORIES.filter((c) => c.value).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </Field>
          <Field label={tr('Scadenza CTE (opzionale)')}>
            <Input type="date" value={upExpiry} onChange={(e) => setUpExpiry(e.target.value)} />
          </Field>
          <label className={buttonClass('primary', 'md', 'w-full')}>
            <Upload className="w-4 h-4" />
            {uploading ? tr('Caricamento...') : tr('Scegli il file')}
            <input type="file" disabled={uploading} accept=".pdf,.xlsx,.xls,.docx,.doc,.csv,.zip" className="hidden" onChange={(e) => { void handleUploadDoc(e.target.files?.[0] || null); e.target.value = ''; }} />
          </label>
        </div>
      </SidePanel>

      {data && data.summary.total > 0 && (
        <StatRow>
          <Stat label={tr('Documenti in archivio')} value={data.summary.total} />
          <Stat label={tr('CTE valide')} value={data.summary.valid} />
          <Stat label={tr('In scadenza entro 30 giorni')} value={data.summary.expiring30} alert={data.summary.expiring30 > 0 && 'amber'} />
          <Stat label={tr('Offerte scadute')} value={data.summary.expired} alert={data.summary.expired > 0 && 'red'} />
        </StatRow>
      )}

      {/* Filtri */}
      <form onSubmit={handleSearch} className="flex flex-wrap items-center gap-2.5 text-xs">
        <Select
          aria-label={tr('Fornitore')}
          value={supplierSlug}
          onChange={(e) => setSupplierSlug(e.target.value)}
          className="w-full md:w-40"
        >
          <option value="">{tr('Tutti i fornitori')}</option>
          {supplierOptions.map((s) => <option key={s.slug} value={s.slug}>{s.label}</option>)}
          {supplierSlug && !supplierOptions.some((s) => s.slug === supplierSlug) && <option value={supplierSlug}>{supplierSlug}</option>}
        </Select>

        <Select
          aria-label={tr('Categoria')}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="w-full md:w-40"
        >
          {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>

        <Select
          aria-label={tr('Scadenza')}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="w-full md:w-40"
        >
          <option value="">{tr('Tutti gli stati scadenza')}</option>
          <option value="VALIDA">{tr('Solo valide')}</option>
          <option value="IN_SCADENZA">{tr('In scadenza (≤ 30 gg)')}</option>
          <option value="SCADUTA">{tr('Scadute')}</option>
          <option value="ND">{tr('Senza scadenza esplicita')}</option>
        </Select>

        <Select
          aria-label={tr('Formato')}
          value={fileTypeFilter}
          onChange={(e) => setFileTypeFilter(e.target.value)}
          className="w-full md:w-40"
        >
          <option value="">{tr('Tutti i formati')}</option>
          {fileTypes.map((ft) => <option key={ft} value={ft}>{ft}</option>)}
        </Select>

        <div className="flex flex-1 basis-96 gap-2.5">
          <SearchInput label={tr('Cerca nome CTE, codice, cartella...')} className="flex-1"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr('Cerca nome CTE, codice, cartella...')}
            />
          <Button type="submit">{tr('Cerca')}</Button>
          <Button
            onClick={resetFilters}
            title={tr('Reset filtri')}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </Button>
          <ColumnPicker cols={table.cols} />
        </div>
      </form>

      {preview && (
        <FilePreview name={preview.fileName} viewUrl={`/api/modulistica/${preview.id}/view`} downloadUrl={`/api/modulistica/${preview.id}/download`} originalUrl={preview.boxUrl} onClose={() => setPreview(null)} />
      )}

      {/* Tabella */}
      {loadError ? <LoadError message={loadError} onRetry={() => void load()} /> : <div className={`${cardClass} overflow-hidden`}>
        <DataTable
          table={table}
          loading={!data}
          caption={tr('Offerte e CTE')}
          empty={supplierSlug || category || statusFilter || fileTypeFilter || q.trim() ? (
            <EmptyState
              title={tr('Nessun documento con questa ricerca o questi filtri')}
              action={<Button onClick={resetFilters}><RotateCcw className="w-3.5 h-3.5" /> {tr('Togli i filtri')}</Button>}
            />
          ) : (
            <EmptyState
              title={tr('Archivio CTE e modulistica vuoto')}
              description={
                canManage
                  ? tr('Caricali con «Carica documento o CTE» oppure collega il portale dell\'agenzia.')
                  : tr('L\'ufficio non ha ancora caricato documenti. Se la tua agenzia ha un portale, collegalo.')
              }
              action={<Link to="/mandati/accessi" className={buttonClass('secondary')}>{tr('I miei accessi')}</Link>}
            />
          )}
        />
      </div>}
    </div>
  );
}
