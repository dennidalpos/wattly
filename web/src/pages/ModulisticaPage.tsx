import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, Download, ExternalLink, RotateCcw,
  Search, Trash2, Upload, XCircle
} from 'lucide-react';
import { api, apiDownloadBlob, can } from '../api/client';
import { useRememberedFilter } from '../context/PreferencesContext';
import { useAuth } from '../context/AuthContext';
import { ColumnPicker } from '../components/ColumnPicker';
import { useConfirm } from '../components/ConfirmDialog';
import { DataTable, DateText, EmptyState, useDataTable, useFormSnapshot, useToast, type DataColumn } from '../components/ui';
import { tr } from '../i18n';

type ModCol = 'supplierLabel' | 'category' | 'fileName' | 'sizeKb' | 'expiryDate' | 'offerStatus' | 'actions';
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
  isLocal: boolean;
  boxUrl: string | null;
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

const CATEGORIES = [
  { value: '', label: tr('Tutte le categorie') },
  { value: 'CTE', label: tr('CTE & Offerte') },
  { value: 'PDA', label: tr('PDA / Contratti') },
  { value: 'VADEMECUM', label: tr('Vademecum / Zone / REMI') },
  { value: 'QUALITY_CALL', label: tr('Quality Call') },
  { value: 'MODULISTICA', label: tr('Modulistica Aggiuntiva / IVA / GDPR') },
  { value: 'PIANO_PROVVIGIONALE', label: tr('Piani Provvigionali') },
  { value: 'ESEMPI', label: tr('Esempi Compilazione') },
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
  const [supplierSlug, setSupplierSlug] = useRememberedFilter('modulistica.supplier', searchParams.get('supplier'));
  const [category, setCategory] = useRememberedFilter('modulistica.category');
  const [statusFilter, setStatusFilter] = useRememberedFilter('modulistica.status');
  const [fileTypeFilter, setFileTypeFilter] = useRememberedFilter('modulistica.fileType');
  const [q, setQ] = useState('');
  const [showUpload, setShowUpload] = useState(false);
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

  const load = async () => {
    const qs = new URLSearchParams();
    if (supplierSlug) qs.set('supplierSlug', supplierSlug);
    if (category) qs.set('category', category);
    if (statusFilter) qs.set('status', statusFilter);
    if (fileTypeFilter) qs.set('fileType', fileTypeFilter);
    if (q.trim()) qs.set('q', q.trim());
    const res = await api<ModulisticaResponse>(`/api/modulistica?${qs.toString()}`);
    setData(res);
  };

  useEffect(() => {
    load();
  }, [supplierSlug, category, statusFilter, fileTypeFilter]);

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
    load();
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

  const handleDelete = async (it: ModulisticaItem) => {
    if (!(await confirm(tr('Eliminare "{{fileName}}" dall\'archivio interno?', { fileName: it.fileName })))) return;
    try {
      await api(`/api/modulistica/${it.id}`, { method: 'DELETE' });
      toast.success(tr('Documento "{{fileName}}" rimosso.', { fileName: it.fileName }));
      await load();
    } catch (e) {
      toast.error(tr('Documento non rimosso: {{message}}', { message: (e as Error).message }));
    }
  };

  const canManage = can(user, 'modulistica.manage');
  const resetFilters = () => { setSupplierSlug(''); setCategory(''); setStatusFilter(''); setFileTypeFilter(''); setQ(''); };

  // Tabella unica (lotto v13): chiave 'modulistica' mantenuta (anche la colonna Azioni, già nelle preferenze salvate)
  const columns = useMemo<DataColumn<ModulisticaItem, ModCol>[]>(() => [
    { key: 'supplierLabel', label: tr('Fornitore'), className: 'font-bold text-slate-800 whitespace-nowrap', sortValue: (it) => it.supplierLabel, render: (it) => it.supplierLabel },
    { key: 'category', label: tr('Categoria'), className: 'whitespace-nowrap', sortValue: (it) => it.category, render: (it) => <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">{it.category}</span> },
    {
      key: 'fileName', label: tr('Documento'), required: true, primary: true, sortValue: (it) => it.fileName,
      render: (it) => <><div className="font-semibold text-slate-900 break-all">{it.fileName}</div><div className="text-xs text-slate-500">{it.folderPath || tr('Archivio')} · {it.fileType || 'FILE'}</div></>
    },
    { key: 'sizeKb', label: tr('Dim.'), align: 'right', className: 'font-mono text-slate-600 whitespace-nowrap', sortValue: (it) => it.sizeKb, render: (it) => tr('{{sizeKb}} KB', { sizeKb: it.sizeKb }) },
    { key: 'expiryDate', label: tr('Scadenza'), className: 'whitespace-nowrap', sortValue: (it) => it.expiryDate || '9999-12-31', render: (it) => <DateText value={it.expiryDate} relative warnDays={30} /> },
    {
      key: 'offerStatus', label: tr('Stato'), className: 'whitespace-nowrap', sortValue: (it) => it.offerStatus,
      render: (it) => (
        <>
          {it.offerStatus === 'VALIDA' && <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold"><CheckCircle2 className="w-3 h-3" /> {tr('Valida')}</span>}
          {it.offerStatus === 'IN_SCADENZA' && <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold"><AlertTriangle className="w-3 h-3" /> {tr('In scadenza')}</span>}
          {it.offerStatus === 'SCADUTA' && <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold"><XCircle className="w-3 h-3" /> {tr('Scaduta')}</span>}
          {it.offerStatus === 'ND' && <span className="text-slate-500">—</span>}
        </>
      )
    },
    {
      key: 'actions', label: tr('Azioni'), required: true, align: 'right', className: 'whitespace-nowrap space-x-1',
      render: (it) => (
        <>
          {it.isLocal && (
            <button type="button" onClick={() => apiDownloadBlob(`/api/modulistica/${it.id}/download`, {}, it.fileName)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-100 font-semibold cursor-pointer">
              <Download className="w-3.5 h-3.5" /> {tr('Scarica')}
            </button>
          )}
          {it.boxUrl && (
            <a href={it.boxUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-200 text-sky-800 hover:bg-sky-50 font-semibold">
              <ExternalLink className="w-3.5 h-3.5" /> {tr('Portale')}
            </a>
          )}
          {canManage && (
            <button type="button" onClick={() => handleDelete(it)} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer" title={tr('Elimina documento')} aria-label={tr('Elimina {{fileName}}', { fileName: it.fileName })}>
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </>
      )
    }
  ], [canManage]);
  const table = useDataTable({ rows: data?.items || [], columns, rowKey: (it) => it.id, persistKey: 'modulistica', defaultSort: { key: 'supplierLabel' } });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">
            {tr('Archivio interno documenti dei mandanti ({{v}})', { v: data?.lastUpdate ? tr('aggiornato al {{v}}', { v: data.lastUpdate.slice(0, 16).replace('T', ' ') }) : tr('database interno') })}
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => setShowUpload(!showUpload)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 text-white text-xs font-bold cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            {tr('Carica Documento / CTE')}
          </button>
        )}
      </div>

      {showUpload && canManage && (
        <div className="bg-white rounded-xl border border-sky-200 p-4 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-bold text-slate-600 mb-1">{tr('Fornitore')}</label>
            <select value={upSupplierSlug} onChange={(e) => setUpSupplierSlug(e.target.value)} className="w-full border border-slate-300 rounded-lg px-2.5 py-2">
              <option value={GENERAL_SLUG}>{tr('Generale (nessun fornitore)')}</option>
              {supplierOptions.filter((s) => s.slug !== GENERAL_SLUG).map((s) => <option key={s.slug} value={s.slug}>{s.label}</option>)}
            </select>
            {catalog.length === 0 && (
              <p className="mt-1 text-xs text-slate-500">{tr('Catalogo fornitori vuoto: aggiungili in')} <Link to="/impostazioni/mandati" className="font-bold text-sky-800 underline">{tr('Mandati e agenzie')}</Link>.</p>
            )}
          </div>
          <div>
            <label className="block font-bold text-slate-600 mb-1">{tr('Categoria')}</label>
            <select value={upCategory} onChange={(e) => setUpCategory(e.target.value)} className="w-full border border-slate-300 rounded-lg px-2.5 py-2">
              {CATEGORIES.filter((c) => c.value).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-600 mb-1">{tr('Scadenza CTE (opzionale)')}</label>
            <input type="date" value={upExpiry} onChange={(e) => setUpExpiry(e.target.value)} className="w-full border border-slate-300 rounded-lg px-2.5 py-2" />
          </div>
          <div className="flex items-end">
            <label className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer">
              <Upload className="w-4 h-4" />
              {uploading ? tr('Caricamento...') : tr('Seleziona File')}
              <input type="file" accept=".pdf,.xlsx,.xls,.docx,.doc,.csv,.zip" className="hidden" onChange={(e) => { void handleUploadDoc(e.target.files?.[0] || null); e.target.value = ''; }} />
            </label>
          </div>
        </div>
      )}

      {data && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-3.5">
            <div className="text-xs font-bold text-slate-500 uppercase">{tr('Documenti in Archivio')}</div>
            <div className="text-2xl font-extrabold text-slate-900 mt-1">{data.summary.total}</div>
          </div>
          <div className="bg-white rounded-xl border border-emerald-200 p-3.5">
            <div className="text-xs font-bold text-emerald-700 uppercase">{tr('CTE Valide (con scad.)')}</div>
            <div className="text-2xl font-extrabold text-emerald-700 mt-1">{data.summary.valid}</div>
          </div>
          <div className="bg-white rounded-xl border border-amber-200 p-3.5">
            <div className="text-xs font-bold text-amber-700 uppercase">{tr('In Scadenza (≤ 30 gg)')}</div>
            <div className="text-2xl font-extrabold text-amber-700 mt-1">{data.summary.expiring30}</div>
          </div>
          <div className="bg-white rounded-xl border border-rose-200 p-3.5">
            <div className="text-xs font-bold text-rose-700 uppercase">{tr('Offerte Scadute')}</div>
            <div className="text-2xl font-extrabold text-rose-700 mt-1">{data.summary.expired}</div>
          </div>
        </div>
      )}

      {/* Filtri */}
      <form onSubmit={handleSearch} className="bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-1 md:grid-cols-6 gap-2.5 text-xs">
        <select
          value={supplierSlug}
          onChange={(e) => setSupplierSlug(e.target.value)}
          className="border border-slate-300 rounded-lg px-2.5 py-2"
        >
          <option value="">{tr('Tutti i fornitori')}</option>
          {supplierOptions.map((s) => <option key={s.slug} value={s.slug}>{s.label}</option>)}
          {supplierSlug && !supplierOptions.some((s) => s.slug === supplierSlug) && <option value={supplierSlug}>{supplierSlug}</option>}
        </select>

        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="border border-slate-300 rounded-lg px-2.5 py-2"
        >
          {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="border border-slate-300 rounded-lg px-2.5 py-2"
        >
          <option value="">{tr('Tutti gli stati scadenza')}</option>
          <option value="VALIDA">{tr('Solo Valide')}</option>
          <option value="IN_SCADENZA">{tr('In scadenza (≤ 30 gg)')}</option>
          <option value="SCADUTA">{tr('Scadute')}</option>
          <option value="ND">{tr('Senza scadenza esplicita')}</option>
        </select>

        <select
          value={fileTypeFilter}
          onChange={(e) => setFileTypeFilter(e.target.value)}
          className="border border-slate-300 rounded-lg px-2.5 py-2"
        >
          <option value="">{tr('Tutti i formati')}</option>
          {fileTypes.map((ft) => <option key={ft} value={ft}>{ft}</option>)}
        </select>

        <div className="md:col-span-2 flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-2.5 top-2.5" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr('Cerca nome CTE, codice, cartella...')}
              className="w-full border border-slate-300 rounded-lg pl-8 pr-3 py-2"
            />
          </div>
          <button type="submit" className="px-3.5 py-2 rounded-lg bg-sky-800 text-white font-bold cursor-pointer">{tr('Cerca')}</button>
          <button
            type="button"
            onClick={resetFilters}
            className="px-2.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
            title={tr('Reset filtri')}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </form>

      {/* Tabella */}
      <div className="flex justify-end"><ColumnPicker cols={table.cols} /></div>
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <DataTable
          table={table}
          loading={!data}
          caption={tr('CTE e modulistica')}
          empty={supplierSlug || category || statusFilter || fileTypeFilter || q.trim() ? (
            <EmptyState
              title={tr('Nessun documento con questa ricerca o questi filtri')}
              action={<button type="button" onClick={resetFilters} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"><RotateCcw className="w-3.5 h-3.5" /> {tr('Togli i filtri')}</button>}
            />
          ) : (
            <EmptyState
              title={tr('Archivio CTE e modulistica vuoto')}
              description={
                canManage
                  ? tr('Carica qui le CTE e i moduli dei mandanti con "Carica Documento / CTE", oppure collega il portale dell\'agenzia (se ne ha uno) per scaricarli in automatico.')
                  : tr('L\'ufficio non ha ancora caricato CTE e moduli dei mandanti. Se la tua agenzia ha un portale, collegalo per scaricarli in automatico.')
              }
              action={<Link to="/impostazioni/portale" className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold">{tr('Portale agenzia')}</Link>}
            />
          )}
        />
      </div>
    </div>
  );
}
