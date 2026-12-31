import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, ExternalLink, RotateCcw, Trash2, Upload } from 'lucide-react';
import { api, can } from '../../api/client';
import { useRememberedFilter } from '../../context/PreferencesContext';
import { useAuth } from '../../context/AuthContext';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { CATEGORIES, DocumentCell, HistoryReason, OfferStatus, type ModulisticaItem, type ModulisticaResponse, type SupplierOption } from './shared';
import { HubHeader } from '../../components/layout/TabHub';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { FilePreview } from '../../components/files/FilePreview';
import { OriginTag } from '../../context/ScopeContext';
import { SupplierLogo } from '../../components/suppliers/SupplierLogo';
import { Button, buttonClass, choiceClass, DataTable, DateText, EmptyState, Field, FilterBar, InfoTip, Input, LoadError, Select, SidePanel, Stat, StatRow, useDataTable, useFormSnapshot, useToast, type DataColumn, type FilterDef, cardClass } from '../../components/ui';
import { fmtDateTime, fmtDayOf } from '../../lib/format';
import { runEach } from '../../lib/bulk';
import { useDownload } from '../../components/files/useDownload';
import { usePortal } from '../../context/PortalContext';
import { localDay } from '@shared/local-day';
import { tr } from '../../i18n';

type ModCol = 'supplierLabel' | 'category' | 'fileName' | 'updatedDate' | 'origin' | 'sizeKb' | 'expiryDate' | 'offerStatus' | 'actions';

const GENERAL_SLUG = 'generale';

/** Documenti e CTE. Quelli che si possono usare o, con `vista=storico` nell'indirizzo, quelli superati: si leggono e basta. */
export function ModulisticaPage() {
  const { hasPortals } = usePortal();
  const confirm = useConfirm();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const history = searchParams.get('vista') === 'storico';
  const [loaded, setLoaded] = useState<{ history: boolean; data: ModulisticaResponse } | null>(null);
  // Passando da una vista all'altra le righe di prima non restano sotto il nome sbagliato
  const data = loaded?.history === history ? loaded.data : null;
  const [loadError, setLoadError] = useState('');
  const [supplierSlug, setSupplierSlug] = useRememberedFilter('modulistica.supplier', searchParams.get('supplier'));
  const [category, setCategory] = useRememberedFilter('modulistica.category');
  const [statusFilter, setStatusFilter] = useRememberedFilter('modulistica.status');
  const [reason, setReason] = useState('');
  const [fileTypeFilter, setFileTypeFilter] = useRememberedFilter('modulistica.fileType');
  const [source, setSource] = useRememberedFilter('modulistica.source');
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
    if (history) qs.set('storico', '1');
    if (history ? reason : statusFilter) qs.set(history ? 'reason' : 'status', history ? reason : statusFilter);
    if (fileTypeFilter) qs.set('fileType', fileTypeFilter);
    if (q.trim()) qs.set('q', q.trim());
    try {
      const res = await api<ModulisticaResponse>(`/api/modulistica?${qs.toString()}`);
      if (seq !== loadSeq.current) return;
      setLoaded({ history, data: res });
      setLoadError('');
    } catch (e) {
      if (seq === loadSeq.current) setLoadError((e as Error).message);
    }
  }, [supplierSlug, category, statusFilter, reason, history, fileTypeFilter, q]);

  // Una breve attesa, così scrivendo non parte una ricerca per lettera
  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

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
      toast.success(upCategory === 'CTE' && upExpiry && upExpiry < localDay()
        ? tr('CTE "{{name}}" già scaduta: è nello Storico.', { name: file.name })
        : tr('Documento "{{name}}" caricato nell\'archivio interno.', { name: file.name }));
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
  const handleDeleteMany = async (list: ModulisticaItem[], clear: () => void) => {
    const message = list.slice(0, 8).map((it) => `• ${it.fileName}`).join('\n') + (list.length > 8 ? `\n${tr('e altri {{n}}', { n: list.length - 8 })}` : '');
    if (!(await confirm({ title: list.length === 1 ? tr('Eliminare "{{fileName}}" dall\'archivio interno?', { fileName: list[0].fileName }) : tr('Eliminare {{n}} documenti dall\'archivio interno?', { n: list.length }), message, confirmLabel: tr('Elimina'), danger: true }))) return;
    const r = await runEach(list, (it) => api(`/api/modulistica/${it.id}`, { method: 'DELETE' }), (it) => it.fileName);
    if (r.ok) toast.success(r.ok === 1 ? tr('Documento rimosso.') : tr('{{n}} documenti rimossi.', { n: r.ok }));
    if (r.failed.length) toast.error(tr('Non rimossi: {{list}}', { list: r.failed.map((f) => `${f.name} (${f.message})`).join('; ') }));
    clear();
    await load();
  };
  const filters: FilterDef[] = [
    { key: 'supplier', label: tr('Fornitore'), value: supplierSlug, onChange: setSupplierSlug, allLabel: tr('Tutti i fornitori'), primary: true, options: supplierOptions.map((s) => ({ value: s.slug, label: s.label })) },
    { key: 'category', label: tr('Categoria'), value: category, onChange: setCategory, allLabel: tr('Tutte le categorie'), primary: true, options: CATEGORIES },
    history ? {
      key: 'reason', label: tr('Motivo'), value: reason, onChange: setReason, allLabel: tr('Tutti i motivi'), primary: true,
      options: [{ value: 'RITIRATO', label: tr('Ritirati') }, { value: 'SCADUTA', label: tr('CTE scadute') }]
    } : {
      key: 'status', label: tr('Scadenza'), value: statusFilter, onChange: setStatusFilter, allLabel: tr('Tutte le scadenze'), primary: true,
      options: [
        { value: 'VALIDA', label: tr('Solo valide') }, { value: 'IN_SCADENZA', label: tr('In scadenza (≤ 30 gg)') },
        { value: 'SCADUTA', label: tr('Con data già passata') }, { value: 'ND', label: tr('Senza scadenza esplicita') }
      ]
    },
    { key: 'fileType', label: tr('Formato'), value: fileTypeFilter, onChange: setFileTypeFilter, allLabel: tr('Tutti i formati'), options: fileTypes.map((t) => ({ value: t, label: t })) },
    ...(hasPortals ? [{ key: 'source', label: tr('Origine'), value: source, onChange: setSource, allLabel: tr('Tutte le origini'), options: [{ value: 'interno', label: tr('Archivio interno') }, { value: 'portale', label: tr('Portale agenzia') }] }] : [])
  ];
  const linkTo = (toHistory: boolean) => {
    const next = new URLSearchParams(searchParams);
    if (toHistory) next.set('vista', 'storico'); else next.delete('vista');
    const query = next.toString();
    return `/offerte${query ? `?${query}` : ''}`;
  };
  const resetFilters = () => { setSupplierSlug(''); setCategory(''); setStatusFilter(''); setReason(''); setFileTypeFilter(''); setSource(''); setQ(''); };

  // Tabella unica (lotto v13): chiave 'modulistica' mantenuta (anche la colonna Azioni, già nelle preferenze salvate)
  const columns = useMemo<DataColumn<ModulisticaItem, ModCol>[]>(() => [
    { key: 'supplierLabel', label: tr('Fornitore'), className: `font-semibold text-slate-800 ${history ? '' : 'whitespace-nowrap'}`, sortValue: (it) => it.supplierLabel, render: (it) => <span className="inline-flex items-center gap-2"><SupplierLogo slug={it.supplierSlug} name={it.supplierLabel} />{it.supplierLabel}</span> },
    { key: 'category', label: tr('Categoria'), className: history ? '' : 'whitespace-nowrap', sortValue: (it) => it.category, render: (it) => it.category },
    {
      key: 'fileName', label: tr('Documento'), required: true, primary: true, sortValue: (it) => it.fileName,
      render: (it) => <DocumentCell it={it} onOpen={setPreview} />
    },
    { key: 'updatedDate', label: history ? tr('Data') : tr('Data documento'), className: 'whitespace-nowrap', sortValue: (it) => it.updatedDate || '', render: (it) => <DateText value={it.updatedDate} /> },
    { key: 'origin', label: tr('Origine'), className: history ? 'md:max-w-28' : 'md:max-w-32', sortValue: (it) => (it.fromPortal ? 0 : 1), render: (it) => <><div>{it.fromPortal ? tr('Portale agenzia') : tr('Archivio interno')}</div><OriginTag origin={it.origin} /><div className="text-xs text-muted">{it.fromPortal ? tr('sincronizzato il {{date}}', { date: fmtDayOf(it.syncedAt) }) : tr('caricato il {{date}}', { date: fmtDayOf(it.syncedAt) })}</div></> },
    { key: 'sizeKb', label: tr('Dim.'), defaultVisible: false, align: 'right', className: 'font-mono text-slate-600 whitespace-nowrap', sortValue: (it) => it.sizeKb, render: (it) => tr('{{sizeKb}} KB', { sizeKb: it.sizeKb }) },
    ...(history ? [] : [{ key: 'expiryDate', label: tr('Scadenza'), className: 'whitespace-nowrap', sortValue: (it) => it.expiryDate || '9999-12-31', render: (it) => <DateText value={it.expiryDate} relative warnDays={30} /> } as DataColumn<ModulisticaItem, ModCol>]),
    history ? {
      key: 'offerStatus', label: tr('Perché è qui'), required: true, className: 'whitespace-nowrap', sortValue: (it) => it.removedDate || it.expiryDate || '',
      render: (it) => <HistoryReason it={it} />
    } : {
      key: 'offerStatus', label: tr('Stato'), className: 'whitespace-nowrap', sortValue: (it) => it.offerStatus,
      render: (it) => <OfferStatus status={it.offerStatus} />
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
  ], [canManage, handleDelete, download, history]);
  const shown = useMemo(() => (data?.items || []).filter((it) => !hasPortals || !source || (source === 'portale') === Boolean(it.fromPortal)), [data?.items, hasPortals, source]);
  const table = useDataTable({ rows: shown, columns, rowKey: (it) => it.id, persistKey: 'modulistica', defaultSort: { key: 'supplierLabel' } });

  return (
    <div className="space-y-5">
      <HubHeader
        subtitle={data?.lastUpdate && tr('Aggiornato al {{v}}', { v: fmtDateTime(data.lastUpdate) })}
        actions={canManage && (
          <Button onClick={() => { upSnap.markSaved(); setShowUpload(true); }} variant="primary">
            <Upload className="w-4 h-4" /> {tr('Carica documento o CTE')}
          </Button>
        )}
      />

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
              <p className="mt-1 text-xs text-muted">{tr('Catalogo fornitori vuoto: aggiungili in')} <Link to="/fornitori" className="font-semibold text-brand underline">{tr('Fornitori e agenzie → Fornitori')}</Link>.</p>
            )}
          </div>
          <Field label={tr('Categoria')}>
            <Select value={upCategory} onChange={(e) => setUpCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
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

      <nav aria-label={tr('Quali documenti vedere')} className="flex flex-wrap items-center gap-2">
        {[false, true].map((h) => (
          <Link key={String(h)} to={linkTo(h)} aria-current={h === history ? 'true' : undefined} className={choiceClass(h === history)}>
            {h ? tr('Storico') : tr('Disponibili')}{loaded && <span className="tabular-nums">{' '}{h ? loaded.data.counts.history : loaded.data.counts.available}</span>}
          </Link>
        ))}
        {history && <InfoTip about={tr('Storico')}>{tr('CTE scadute e documenti ritirati dal fornitore: si aprono e si scaricano, ma non si usano più altrove.')}</InfoTip>}
      </nav>

      {!history && data && data.summary.total > 0 && (
        <StatRow>
          <Stat label={tr('Documenti in archivio')} value={data.summary.total} />
          <Stat label={tr('CTE valide')} value={data.summary.valid} />
          <Stat label={tr('In scadenza entro 30 giorni')} value={data.summary.expiring30} alert={data.summary.expiring30 > 0 && 'amber'} />
        </StatRow>
      )}

      <FilterBar
        search={{ value: q, onChange: setQ, placeholder: tr('Cerca nome CTE, codice, cartella...'), label: tr('Cerca nei documenti') }}
        filters={filters}
        resultCount={table.rows.length}
        onReset={resetFilters}
        compact
      >
        <ColumnPicker cols={table.cols} />
      </FilterBar>

      {preview && (() => {
        const localRows = table.rows.filter((it) => it.isLocal);
        const idx = localRows.findIndex((it) => it.id === preview.id);
        const hasList = localRows.length > 1 && idx >= 0;
        return (
          <FilePreview
            name={preview.fileName}
            viewUrl={`/api/modulistica/${preview.id}/view`}
            downloadUrl={`/api/modulistica/${preview.id}/download`}
            originalUrl={preview.boxUrl}
            onPrev={hasList && idx > 0 ? () => setPreview(localRows[idx - 1]) : undefined}
            onNext={hasList && idx < localRows.length - 1 ? () => setPreview(localRows[idx + 1]) : undefined}
            positionLabel={hasList ? `${idx + 1} / ${localRows.length}` : undefined}
            onClose={() => setPreview(null)}
          />
        );
      })()}

      {/* Tabella */}
      {loadError ? <LoadError message={loadError} onRetry={() => void load()} /> : <div className={`${cardClass} overflow-hidden`}>
        <DataTable
          table={table}
          loading={!data}
          caption={tr('Documenti e CTE')}
          bulkActions={canManage ? (rows, clear) => (
            <Button size="sm" variant="dangerOutline" onClick={() => void handleDeleteMany(rows, clear)}><Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Elimina')}</Button>
          ) : undefined}
          empty={supplierSlug || category || (history ? reason : statusFilter) || fileTypeFilter || q.trim() ? (
            <EmptyState
              title={tr('Nessun documento con questa ricerca o questi filtri')}
              action={<Button onClick={resetFilters}><RotateCcw className="w-3.5 h-3.5" /> {tr('Togli i filtri')}</Button>}
            />
          ) : history ? (
            <EmptyState title={tr('Storico vuoto')} description={tr('Le CTE scadute e i documenti ritirati dal fornitore arrivano qui da soli.')} />
          ) : (
            <EmptyState
              title={tr('Nessun documento o CTE in archivio')}
              description={
                canManage
                  ? hasPortals ? tr('Caricali con «Carica documento o CTE» oppure collega il portale dell\'agenzia.') : tr('Caricali con «Carica documento o CTE».')
                  : hasPortals ? tr('L\'ufficio non ha ancora caricato documenti. Se la tua agenzia ha un portale, collegalo.') : tr('L\'ufficio non ha ancora caricato documenti.')
              }
              action={hasPortals && <Link to="/portali/accessi" className={buttonClass('secondary')}>{tr('Accessi ai portali')}</Link>}
            />
          )}
        />
      </div>}
    </div>
  );
}
