import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, BellOff, BookOpen, CheckCircle2, ChevronDown, Handshake, Images, ListChecks, Merge, Pencil, Plus, Power, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import { api, can } from '../../api/client';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { RecordFiles } from '../../components/files/RecordFiles';
import { ModuleRules } from '../../components/suppliers/ModuleRules';
import { RuleSources, toRecheck } from '../../components/suppliers/RuleSources';
import { SupplierLogo, useOtherSuppliers } from '../../components/suppliers/SupplierLogo';
import { OtherSupplierLogosPanel, SupplierLogoEditor } from '../../components/suppliers/SupplierLogoEditor';
import { Button, buttonClass, CardHeader, cardClass, EmptyState, Field, Menu, MenuItem, Notice, PageSkeleton, ScrollBox, SearchInput, Select, useToast } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { affiliationName, changesFrom, rulesInForce, type SupplierAffiliation } from '../../lib/affiliations';
import { countSelected, fmtDate } from '../../lib/format';
import { useLatest } from '../../lib/useLatest';
import { describeRules } from '../../lib/supplier-rules';
import { MandatePanel } from './forms';
import { MergePanel, RulesPanel, SupplierContacts, SupplierPanel, useRemoveSupplier } from './supplier-forms';
import { SupplierCatalogTab } from './SupplierCatalogTab';
import { useMandateData, type Supplier, type SupplierMandate } from './data';
import { tr } from '../../i18n';

const MANDATE_LABELS: Record<SupplierMandate['status'], string> = {
  ATTIVO: tr('Mandato attivo'),
  NON_INIZIATO: tr('Mandato non ancora iniziato'),
  SOSPESO: tr('Mandato sospeso'),
  SCADUTO: tr('Mandato scaduto'),
  CESSATO: tr('Mandato cessato')
};
const mandateLabel = ({ mandate: m, mandateToConfigure }: Supplier) => (m ? MANDATE_LABELS[m.status] : mandateToConfigure ? tr('Mandato da configurare') : tr('Nessun mandato'));
const mandateTone = ({ mandate: m }: Supplier) => (m?.status === 'ATTIVO' ? 'bg-emerald-100 text-emerald-800' : m && m.status !== 'CESSATO' ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-700');

interface DivergenceFieldDiff { field: string; label: string; current: string | null; authoritative: string | null }
interface CatalogDivergence {
  supplierId: number;
  supplierSlug: string;
  supplierName: string;
  partitaIva: string | null;
  kind: 'MISSING_IN_CATALOG' | 'UNLINKED_VAT' | 'DATA_DIFF' | 'COMMODITY_MISMATCH';
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  detail: string;
  fingerprint: string;
  affectedLayers: string[];
  diffs: DivergenceFieldDiff[];
  suggestedVat: string | null;
  acknowledged: boolean;
  acknowledgedAt: string | null;
  acknowledgedByName: string | null;
}

/** Con chi e in quali date vale il mandato. */
function mandateDetail(m: SupplierMandate): string {
  return [
    m.agencyName ? tr('Tramite {{name}}', { name: m.agencyName }) : tr('Diretto con il fornitore'),
    m.userName,
    m.startDate && tr('dal {{date}}', { date: fmtDate(m.startDate) }),
    m.endDate ? tr('fino al {{date}}', { date: fmtDate(m.endDate) }) : tr('senza scadenza indicata')
  ].filter(Boolean).join(' · ');
}

/** Pannello aperto, con ciò che si modifica com'era aprendolo: tornando indietro il pannello non passa a un altro fornitore. */
type Panel =
  | { kind: 'new' }
  | { kind: 'data' | 'merge'; s: Supplier }
  | { kind: 'rules'; s: Supplier; affiliation: SupplierAffiliation | null }
  | { kind: 'mandate'; s: Supplier };

/**
 * Fornitori e agenzie → Fornitori: 2 schede in cima (`I miei fornitori` e `Elenco ufficiale` ARERA) senza menu `⋯`.
 * I dati autorevoli (Livello 1) restano separati dai fornitori configurati (Livello 2) e dai moduli/agenzie/mandati (Livello 3).
 */
export function SuppliersPage() {
  const { user } = useAuth();
  const toast = useToast();
  const canManage = can(user, 'suppliers.manage');
  const { suppliers, openDivergencesTotal, loading, error, reload } = useMandateData();
  const [search, setSearch] = useState('');
  const [mandate, setMandate] = useState('');
  const [agency, setAgency] = useState('');
  const [activeFilter, setActiveFilter] = useState<'active' | 'inactive' | 'all'>('all');
  const [divergentAsked, setOnlyDivergent] = useState(false);
  const [sort, setSort] = useState<'name' | 'total' | 'ko'>('total');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [logosOpen, setLogosOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [params, setParams] = useSearchParams();
  // Sistemata l'ultima divergenza il filtro sparisce: acceso, lascerebbe l'elenco vuoto senza modo di toglierlo
  const onlyDivergent = divergentAsked && openDivergencesTotal > 0;
  const otherLogos = useOtherSuppliers().length;

  const isOfficialTab = params.get('tab') === 'ufficiale' || params.get('elenco') === '1';
  const setTab = (tab: 'mine' | 'official') => {
    const next = new URLSearchParams(params);
    next.delete('elenco');
    if (tab === 'official') next.set('tab', 'ufficiale');
    else next.delete('tab');
    setParams(next, { replace: true });
  };

  const asked = suppliers.find((s) => s.id === Number(params.get('fornitore')) || s.slug === params.get('supplier'));
  const open = (slug: string) => setParams({ supplier: slug }, { replace: Boolean(asked) });
  const saved = async (slug: string) => { await reload(); open(slug); };
  const remove = useRemoveSupplier(() => { setParams({}, { replace: true }); void reload(); });

  const detail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!asked?.id || !window.matchMedia('(max-width: 1023px)').matches) return;
    detail.current?.focus({ preventScroll: true });
    detail.current?.scrollIntoView();
  }, [asked?.id]);

  const agencies = useMemo(() => [...new Map(suppliers.flatMap((s) => s.affiliations.map((a) => [a.key, affiliationName(a)] as const)))].sort((a, b) => a[1].localeCompare(b[1], 'it')), [suppliers]);
  const activeCount = useMemo(() => suppliers.filter((s) => s.isActive !== false).length, [suppliers]);
  const inactiveCount = suppliers.length - activeCount;

  const shown = useMemo(() => {
    const text = search.trim().toLowerCase();
    return suppliers
      .filter((s) => (!agency || s.affiliations.some((a) => a.key === agency))
        && (!mandate || (s.mandate?.status === 'ATTIVO') === (mandate === 'active'))
        && (activeFilter === 'all' || (activeFilter === 'active' ? s.isActive !== false : s.isActive === false))
        && (!onlyDivergent || s.openDivergencesCount > 0)
        && s.name.toLowerCase().includes(text))
      .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name, 'it') : sort === 'ko' ? b.stats.koCount - a.stats.koCount : b.stats.total - a.stats.total));
  }, [suppliers, agency, mandate, activeFilter, onlyDivergent, search, sort]);

  const selected = asked || shown[0] || [...suppliers].sort((a, b) => b.stats.total - a.stats.total)[0];

  const toggleBulkId = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const runBulkActive = async (isActive: boolean) => {
    setBulkBusy(true);
    try {
      const r = await api<{ updated: number }>('/api/suppliers/bulk-active', {
        method: 'PATCH',
        body: JSON.stringify({ ids: [...selectedIds], isActive })
      });
      setSelectedIds(new Set());
      await reload();
      toast.success(r.updated === 1 ? (isActive ? tr('Riattivato 1 fornitore.') : tr('Segnato 1 fornitore come non trattato.')) : isActive ? tr('Riattivati {{n}} fornitori.', { n: r.updated }) : tr('Segnati {{n}} fornitori come non trattati.', { n: r.updated }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  if (loading) return <PageSkeleton />;
  if (error && !suppliers.length) return null;

  const add = <Button variant="primary" size="sm" onClick={() => setPanel({ kind: 'new' })}><Plus className="w-4 h-4" /> {tr('Nuovo fornitore')}</Button>;
  const officialBtn = <Button size="sm" onClick={() => setTab('official')}><ListChecks className="w-4 h-4" /> {tr('Elenco ufficiale')}</Button>;
  const logosLabel = tr('Loghi di altri fornitori ({{n}})', { n: otherLogos });
  const active = [agency, mandate, activeFilter !== 'all' ? activeFilter : '', onlyDivergent ? 'div' : ''].filter(Boolean).length;
  const closePanel = () => setPanel(null);

  return (
    <>
      <Breadcrumbs onlyExplicit currentLabel={isOfficialTab ? tr('Elenco ufficiale') : selected ? selected.name : tr('Fornitori')} />

      {/* 2 schede a tutta larghezza: nessun menu nascosto */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
        <div role="tablist" aria-label={tr('Vista fornitori')} className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            role="tab"
            aria-selected={!isOfficialTab}
            onClick={() => setTab('mine')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer focus-ring inline-flex items-center gap-2 ${!isOfficialTab ? 'bg-brand text-white' : 'bg-head text-slate-700 hover:bg-slate-200/70'}`}
          >
            {tr('I miei fornitori')}
            <span className={`rounded px-1.5 py-0.5 text-[11px] ${!isOfficialTab ? 'bg-black/20 text-white' : 'bg-slate-200 text-slate-700'}`}>{activeCount}</span>
            {openDivergencesTotal > 0 && (
              <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900" title={tr('Divergenze con elenco ufficiale')}>
                {openDivergencesTotal}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isOfficialTab}
            onClick={() => setTab('official')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer focus-ring inline-flex items-center gap-1.5 ${isOfficialTab ? 'bg-brand text-white' : 'bg-head text-slate-700 hover:bg-slate-200/70'}`}
          >
            <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />
            {tr('Elenco ufficiale')}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManage && otherLogos > 0 && (
            <Button size="sm" onClick={() => setLogosOpen(true)} icon={<Images className="w-3.5 h-3.5" />}>{logosLabel}</Button>
          )}
          {add}
        </div>
      </div>

      {isOfficialTab ? (
        <SupplierCatalogTab
          openDivergences={openDivergencesTotal}
          onChanged={() => void reload()}
          onOpenSupplier={(slug) => setParams({ supplier: slug })}
          onShowDivergences={() => { setOnlyDivergent(true); setActiveFilter('all'); setTab('mine'); }}
        />
      ) : !selected ? (
        <div className={cardClass}>
          <CardHeader title={tr('Fornitori')} count={0} />
          <EmptyState
            title={tr('Nessun fornitore inserito.')}
            description={tr('Scarica l\'elenco ufficiale ARERA per scegliere i tuoi fornitori, oppure aggiungili a mano.')}
            action={<div className="flex flex-wrap justify-center gap-2">{officialBtn}{add}</div>}
          />
        </div>
      ) : (
        // Una o tre colonne secondo lo spazio vero (@container): con un documento affiancato il fornitore scelto sta sopra e l'elenco sotto
        <div className="@container"><div className="grid grid-cols-1 @min-[45rem]:grid-cols-3 gap-6">
          <div className={`${cardClass} overflow-hidden h-fit lg:@max-[45rem]:order-last ${asked ? 'max-lg:hidden' : ''}`}>
            <CardHeader
              title={tr('Fornitori')}
              count={suppliers.length}
              info={tr('Elenco condiviso: un fornitore inserito da un agente è disponibile per tutti. I non trattati escono dai selettori ma conservano lo storico.')}
            />
            <div className="p-3 border-b border-line bg-head space-y-2 text-xs">
              <div className="flex items-center gap-1.5">
                <SearchInput className="flex-1 min-w-0" label={tr('Filtra fornitore...')} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('Filtra fornitore...')} />
                <Button onClick={() => setFiltersOpen(!filtersOpen)} aria-expanded={filtersOpen} aria-controls="supplier-filters" icon={<SlidersHorizontal className="w-3.5 h-3.5" />}>
                  {active ? tr('Filtri ({{n}})', { n: active }) : tr('Filtri')}
                </Button>
              </div>
              {openDivergencesTotal > 0 && (
                <button
                  type="button"
                  onClick={() => setOnlyDivergent((v) => !v)}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded border text-xs font-semibold cursor-pointer transition ${onlyDivergent ? 'border-amber-500 bg-amber-100 text-amber-900' : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'}`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                    {onlyDivergent ? tr('Mostrando solo divergenze ({{n}})', { n: openDivergencesTotal }) : tr('Divergenze con elenco ufficiale ({{n}})', { n: openDivergencesTotal })}
                  </span>
                  <span>{onlyDivergent ? tr('Azzera') : tr('Filtra')}</span>
                </button>
              )}
              <div id="supplier-filters" hidden={!filtersOpen} className="space-y-2">
                <Select aria-label={tr('Stato fornitore')} value={activeFilter} onChange={(e) => setActiveFilter(e.target.value as typeof activeFilter)}>
                  <option value="all">{tr('Tutti ({{n}})', { n: suppliers.length })}</option>
                  <option value="active">{tr('Solo attivi ({{n}})', { n: activeCount })}</option>
                  <option value="inactive">{tr('Non trattati ({{n}})', { n: inactiveCount })}</option>
                </Select>
                {agencies.length > 1 && (
                  <Select aria-label={tr('Agenzia')} value={agency} onChange={(e) => setAgency(e.target.value)}>
                    <option value="">{tr('Tutte le agenzie')}</option>
                    {agencies.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                  </Select>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <Select aria-label={tr('Mandato')} value={mandate} onChange={(e) => setMandate(e.target.value)} className="w-auto">
                    <option value="">{tr('Tutti i fornitori')}</option>
                    <option value="active">{tr('Con mandato attivo')}</option>
                    <option value="none">{tr('Senza mandato attivo')}</option>
                  </Select>
                  <Select aria-label={tr('Ordina per')} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="w-auto">
                    <option value="total">{tr('Ordina: Pratiche')}</option>
                    <option value="name">{tr('Ordina: Nome A-Z')}</option>
                    <option value="ko">{tr('Ordina: Più KO')}</option>
                  </Select>
                </div>
              </div>
            </div>

            {canManage && selectedIds.size > 0 && (
              <div className="px-3 py-2 border-b border-line bg-sky-50 flex flex-wrap items-center justify-between gap-1.5 text-xs">
                <span className="font-semibold text-sky-900">{countSelected(selectedIds.size)}</span>
                <div className="flex flex-wrap gap-1">
                  <Button size="xs" disabled={bulkBusy} onClick={() => void runBulkActive(true)}>{tr('Attiva')}</Button>
                  <Button size="xs" disabled={bulkBusy} onClick={() => void runBulkActive(false)}>{tr('Non trattato')}</Button>
                  <Button size="xs" onClick={() => setSelectedIds(new Set())}>{tr('Annulla')}</Button>
                </div>
              </div>
            )}

            <ScrollBox height="screen" className="divide-y divide-line">
              {shown.length === 0 && <EmptyState title={tr('Nessun fornitore con questi filtri')} />}
              {shown.map((s) => (
                <SupplierRow
                  key={s.id}
                  s={s}
                  active={selected.id === s.id}
                  canManage={canManage}
                  checked={selectedIds.has(s.id)}
                  onToggleCheck={() => toggleBulkId(s.id)}
                  onOpen={() => open(s.slug)}
                />
              ))}
            </ScrollBox>
          </div>

          <div ref={detail} tabIndex={-1} className={`@min-[45rem]:col-span-2 min-w-0 space-y-2 scroll-mt-bar outline-none ${asked ? '' : 'max-lg:hidden'}`}>
            <Link to="/fornitori" className="lg:hidden inline-block text-xs font-semibold text-brand tap-link hover:underline">{tr('Tutti i fornitori')}</Link>
            <SupplierDetail
              s={selected}
              canManage={canManage}
              canMerge={suppliers.length > 1}
              rulesKey={params.get('affiliazione')}
              onRulesOf={(key) => setParams({ supplier: selected.slug, affiliazione: key }, { replace: true })}
              onEdit={setPanel}
              onRemove={() => void remove(selected)}
              onSaved={() => void reload()}
            />
          </div>
        </div></div>
      )}

      <OtherSupplierLogosPanel open={logosOpen} onClose={() => setLogosOpen(false)} />
      {(panel?.kind === 'new' || panel?.kind === 'data') && <SupplierPanel s={panel.kind === 'data' ? panel.s : null} onClose={closePanel} onSaved={(slug) => void saved(slug)} />}
      {panel?.kind === 'rules' && <RulesPanel s={panel.s} affiliation={panel.affiliation} onClose={closePanel} onSaved={() => void reload()} />}
      {panel?.kind === 'merge' && <MergePanel s={panel.s} others={suppliers.filter((x) => x.id !== panel.s.id).sort((a, b) => a.name.localeCompare(b.name, 'it'))} onClose={closePanel} onSaved={(slug) => void saved(slug)} />}
      {panel?.kind === 'mandate' && <MandatePanel m={null} defaultSupplierId={panel.s.id} onClose={closePanel} />}
    </>
  );
}

/** Agenzie con cui si vende: le prime due per nome, delle altre il numero. */
function agencyNames(s: Supplier): string {
  const names = s.affiliations.filter((a) => a.key !== 'diretti').map(affiliationName);
  return names.length > 3 ? tr('{{names}} e altre {{n}}', { names: names.slice(0, 2).join(' · '), n: names.length - 2 }) : names.join(' · ');
}

function SupplierRow({
  s,
  active,
  canManage,
  checked,
  onToggleCheck,
  onOpen
}: {
  s: Supplier;
  active: boolean;
  canManage: boolean;
  checked: boolean;
  onToggleCheck: () => void;
  onOpen: () => void;
}) {
  const levels = [s, ...s.affiliations];
  const stopped = levels.map((l) => l.rulesOrigin).find((o) => o && o.state !== 'ON');
  return (
    <div className={`flex items-start gap-2 px-3 py-3 hover:bg-slate-50 transition ${active ? 'lg:bg-sky-50 lg:shadow-[inset_3px_0_0_var(--color-brand)]' : ''}`}>
      {canManage && (
        <div className="pt-1">
          <input type="checkbox" className="h-4 w-4 accent-brand rounded cursor-pointer" checked={checked} onChange={onToggleCheck} aria-label={tr('Seleziona {{name}}', { name: s.name })} />
        </div>
      )}
      <button type="button" onClick={onOpen} aria-current={active ? 'true' : undefined} className="flex-1 min-w-0 text-left flex items-center gap-3 cursor-pointer focus-ring-inset">
        <SupplierLogo slug={s.slug} name={s.name} />
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`font-semibold text-sm break-words ${s.isActive === false ? 'text-muted' : 'text-slate-900'}`}>{s.name}</span>
            {s.isActive === false && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">{tr('Non trattato')}</span>}
          </div>
          <div className="text-xs text-muted">{mandateLabel(s)}</div>
          {agencyNames(s) && <div className="text-xs text-muted break-words">{agencyNames(s)}</div>}
          {s.openDivergencesCount > 0 && <div className="text-xs font-medium text-amber-800">{tr('Divergenza ARERA')}</div>}
          {stopped && <div className="text-xs text-amber-800">{stopped.state === 'DROPPED' ? tr('Non più nel suo modulo') : stopped.state === 'PROBLEM' ? tr('Il suo modulo non funziona') : tr('Modulo spento')}</div>}
          {levels.some((l) => toRecheck(l.sources)) && <div className="text-xs font-medium text-amber-800">{tr('Regole da ricontrollare')}</div>}
        </div>
        <div className="text-right text-xs">
          <div className="font-semibold text-slate-800">{tr('{{total}} prat.', { total: s.stats.total })}</div>
          {s.stats.koCount > 0 && <div className="text-xs text-rose-700 font-medium">{tr('{{koCount}} KO', { koCount: s.stats.koCount })}</div>}
          {s.cte && s.cte.expiring > 0 && (
            <div title={tr('CTE in scadenza entro 30 giorni')} className="mt-0.5 inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-semibold">{tr('{{expiring}} in scadenza', { expiring: s.cte.expiring })}</div>
          )}
        </div>
      </button>
    </div>
  );
}

/** Sezione divergenze con le fonti autorevoli (ARERA), con Applica / Spegni avviso / Riattiva. */
function SupplierDivergences({ s, canManage, onChanged }: { s: Supplier; canManage: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [items, setItems] = useState<CatalogDivergence[]>([]);
  const [showAck, setShowAck] = useState(false);
  const [busy, setBusy] = useState('');

  const supplierId = s.id;
  const startLoad = useLatest();
  const load = useCallback(async () => {
    const isLast = startLoad();
    try {
      const r = await api<{ divergences: CatalogDivergence[] }>(`/api/supplier-catalog/divergences?supplierId=${supplierId}&includeAcknowledged=1`);
      if (isLast()) setItems(r.divergences);
    } catch {
      if (isLast()) setItems([]);
    }
  }, [supplierId, startLoad]);

  // Anche dopo una modifica ai suoi dati: l'elenco dei fornitori si è riletto
  useEffect(() => { void load(); }, [load, s]);

  const openItems = items.filter((d) => !d.acknowledged);
  const ackItems = items.filter((d) => d.acknowledged);
  if (!openItems.length && !ackItems.length) return null;

  const act = async (key: string, fn: () => Promise<string>) => {
    setBusy(key);
    try {
      toast.success(await fn());
      await load();
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const renderCard = (d: CatalogDivergence) => (
    <Notice key={`${d.kind}:${d.fingerprint}`} tone={d.acknowledged ? 'info' : d.severity === 'HIGH' ? 'error' : 'warning'} className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 grow basis-60 space-y-1">
          <div className="font-semibold flex flex-wrap items-center gap-1.5">
            {d.acknowledged ? <BellOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
            <span>{d.title}</span>
          </div>
          <p>{d.detail}</p>
          {d.affectedLayers.length > 0 && (
            <p className="text-[11px] opacity-90">{tr('Livelli collegati: {{layers}}', { layers: d.affectedLayers.join(' · ') })}</p>
          )}
          {d.diffs.length > 0 && (
            <ul className="space-y-0.5 text-[11px] mt-1">
              {d.diffs.map((f) => (
                <li key={f.field}>
                  <b>{f.label}:</b> <span className="line-through opacity-75">{f.current || '—'}</span> → <span className="font-semibold">{f.authoritative || '—'}</span>
                </li>
              ))}
            </ul>
          )}
          {d.acknowledged && (
            <p className="text-[11px] opacity-80">
              {tr('Avviso spento da {{who}} il {{date}}', { who: d.acknowledgedByName || tr('utente'), date: d.acknowledgedAt ? fmtDate(d.acknowledgedAt) : '' })}
            </p>
          )}
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {(d.kind === 'DATA_DIFF' || d.kind === 'UNLINKED_VAT' || d.kind === 'COMMODITY_MISMATCH') && (
              <Button
                size="xs"
                variant="primary"
                loading={busy === `apply:${d.kind}`}
                disabled={busy !== ''}
                onClick={() => void act(`apply:${d.kind}`, async () => {
                  await api('/api/supplier-catalog/divergences/apply', {
                    method: 'POST',
                    body: JSON.stringify({ supplierId, kind: d.kind })
                  });
                  return tr('Dati autorevoli applicati al fornitore.');
                })}
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> {tr('Applica da ARERA')}
              </Button>
            )}
            {!d.acknowledged ? (
              <Button
                size="xs"
                loading={busy === `ack:${d.kind}`}
                disabled={busy !== ''}
                onClick={() => void act(`ack:${d.kind}`, async () => {
                  await api('/api/supplier-catalog/divergences/ack', {
                    method: 'POST',
                    body: JSON.stringify({ supplierId, kind: d.kind, fingerprint: d.fingerprint })
                  });
                  return tr('Avviso spento.');
                })}
              >
                <BellOff className="w-3.5 h-3.5" /> {tr('Spegni avviso')}
              </Button>
            ) : (
              <Button
                size="xs"
                loading={busy === `unack:${d.kind}`}
                disabled={busy !== ''}
                onClick={() => void act(`unack:${d.kind}`, async () => {
                  await api('/api/supplier-catalog/divergences/ack', {
                    method: 'DELETE',
                    body: JSON.stringify({ supplierId, kind: d.kind })
                  });
                  return tr('Avviso riattivato.');
                })}
              >
                {tr('Riattiva avviso')}
              </Button>
            )}
          </div>
        )}
      </div>
    </Notice>
  );

  return (
    <div className="space-y-2">
      {openItems.map(renderCard)}
      {ackItems.length > 0 && (
        <div className="space-y-2">
          <button type="button" onClick={() => setShowAck((v) => !v)} className="text-xs font-semibold text-muted hover:text-slate-900 underline cursor-pointer">
            {showAck ? tr('Nascondi avvisi spenti ({{n}})', { n: ackItems.length }) : tr('Mostra avvisi spenti ({{n}})', { n: ackItems.length })}
          </button>
          {showAck && ackItems.map(renderCard)}
        </div>
      )}
    </div>
  );
}

/** Livello di regole scelto: il fornitore stesso o un'affiliazione. Fonti, origine, zone e regole seguono la scelta. */
function RuleLevel({ s, chosen, canManage, onEdit, onSaved }: { s: Supplier; chosen: SupplierAffiliation | null; canManage: boolean; onEdit: () => void; onSaved: () => void }) {
  const level = chosen ?? s;
  const r = (chosen ? rulesInForce(chosen) : s.rules) as Record<string, any>;
  const linesOf = (rules: object) => new Set(describeRules(rules).flatMap((sec) => sec.lines.map((l) => `${sec.title}|${l.label}|${l.value}`)));
  const [ofSupplier, underHand] = [linesOf(s.rules), linesOf(chosen ? chosen.base : s.rules)];
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
  const from = (inSupplier: boolean, inBase: boolean) => {
    if (!chosen || (inSupplier && !s.hasRules)) return null;
    if (inSupplier) return <span className="ml-1.5 inline-block rounded px-1.5 text-xs font-semibold bg-slate-200 text-slate-700">{tr('dal fornitore')}</span>;
    if (inBase) return chosen.fromModule ? null : <span className="ml-1.5 inline-block rounded px-1.5 text-xs font-semibold bg-sky-100 text-sky-900">{tr('dal modulo')}</span>;
    return <span className="ml-1.5 inline-block rounded px-1.5 text-xs font-semibold bg-amber-100 text-amber-900">{tr('a mano')}</span>;
  };
  const changes = chosen ? Object.keys(changesFrom(s.rules, chosen)).length : 0;
  return (
    <div className="space-y-3">
      {level.hasRules && <RuleSources sources={level.sources} />}
      {level.rulesOrigin && <ModuleRules key={`${s.id}|${chosen?.key ?? ''}`} id={s.id} rules={r} rulesVersion={level.rulesVersion} affiliation={chosen} origin={level.rulesOrigin} onSaved={onSaved} />}
      {level.territorialSources.length > 0 && <p className="text-slate-700 break-words"><b>{tr('Comuni e REMI')}</b>: {level.territorialSources.map((t) => (t.file ? tr('{{file}} del {{date}}', { file: t.file, date: fmtDate(t.date) }) : fmtDate(t.date))).join(' · ')}</p>}
      {chosen && s.hasRules && level.hasRules && <p className="text-muted">{changes === 0 ? tr('Nessuna differenza: valgono le regole del fornitore.') : changes === 1 ? tr('1 voce cambia rispetto alle regole del fornitore.') : tr('{{n}} voci cambiano rispetto alle regole del fornitore.', { n: changes })}</p>}
      {canManage && level.hasRules && <Button size="sm" onClick={onEdit}><Pencil className="w-3.5 h-3.5" /> {tr('Modifica regole')}</Button>}
      {!level.hasRules ? (
        <EmptyState
          title={tr('Nessuna regola registrata')}
          description={chosen ? tr('Né il fornitore né {{name}} hanno regole: la verifica non può dire se una pratica va bene.', { name: affiliationName(chosen) }) : tr('Qui vanno le regole ufficiali del fornitore. Finché mancano valgono solo quelle dell\'agenzia o del mandato.')}
          action={canManage && <Button variant="primary" onClick={onEdit}><Pencil className="w-4 h-4" /> {tr('Modifica regole')}</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 @min-[62rem]:grid-cols-2 gap-x-6 gap-y-4">
          {describeRules(r).map((sec) => (
            <section key={sec.title}>
              <h3 className="font-semibold text-slate-900 mb-1">{sec.title}</h3>
              <dl className="divide-y divide-line">
                {sec.lines.map((l) => {
                  const id = `${sec.title}|${l.label}|${l.value}`;
                  return (
                    <div key={l.label} className="grid grid-cols-[9.5rem_1fr] gap-2 py-1">
                      <dt className="text-muted">{l.label}</dt>
                      <dd className={`font-medium break-words ${l.tone === 'stop' ? 'text-rose-700' : 'text-slate-800'}`}>{l.value}{from(ofSupplier.has(id), underHand.has(id))}</dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          ))}
          {r.borderlineNotes?.length > 0 && (
            <section>
              <h3 className="font-semibold text-slate-900 mb-1">{tr('Casi particolari e note')}{from(same(r.borderlineNotes, s.rules.borderlineNotes), same(r.borderlineNotes, chosen?.base.borderlineNotes))}</h3>
              <ul className="list-disc pl-4 space-y-1 text-slate-800">{r.borderlineNotes.map((n: string) => <li key={n}>{tr(n).replaceAll('->', '→')}</li>)}</ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

/** Un fornitore: divergenze autorevoli, regole per livello, dati, rapporto (diretto/agenzia), toggle attivo/non trattato, logo e documenti. */
function SupplierDetail({ s, canManage, canMerge, rulesKey, onRulesOf, onEdit, onRemove, onSaved }: {
  s: Supplier; canManage: boolean; canMerge: boolean; rulesKey: string | null;
  onRulesOf: (key: string) => void; onEdit: (panel: Panel) => void; onRemove: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const [toggling, setToggling] = useState(false);
  const affiliations = s.affiliations.some((a) => a.key !== 'diretti' || a.ownZones || Object.keys(a.differences).length > 0) ? s.affiliations : [];
  const written = affiliations.filter((a) => a.hasRules);
  const byDefault = !canManage && affiliations.length === 1 ? affiliations[0].key : s.hasRules ? '' : (written.find((a) => a.own) || written[0])?.key ?? '';
  const chosen = affiliations.find((a) => a.key === (rulesKey ?? byDefault)) || null;
  const option = (a: SupplierAffiliation) => <option key={a.key} value={a.key}>{a.hasRules ? affiliationName(a) : tr('{{name}} (nessuna regola)', { name: affiliationName(a) })}</option>;
  const [withModule, others] = [affiliations.filter((a) => a.fromModule), affiliations.filter((a) => !a.fromModule)];

  const toggleActive = async () => {
    setToggling(true);
    try {
      await api(`/api/suppliers/${s.id}`, { method: 'PUT', body: JSON.stringify({ isActive: s.isActive === false }) });
      onSaved();
      toast.success(s.isActive === false ? tr('Fornitore riattivato.') : tr('Fornitore segnato come non trattato.'));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setToggling(false);
    }
  };

  return (
    <div className={cardClass}>
      <CardHeader
        title={s.name}
        actions={
          <>
            <Link to={`/offerte?supplier=${s.slug}`} className={buttonClass('secondary', 'xs')}><BookOpen className="w-3.5 h-3.5" /> {tr('Documenti e CTE')}</Link>
            <Link to={`/pratiche/verifica?supplier=${s.slug}`} className={buttonClass('secondary', 'xs')}><ShieldCheck className="w-3.5 h-3.5" /> {tr('Zone servite')}</Link>
            {s.isActive === false && <span className="px-2.5 py-1 rounded text-xs font-semibold bg-slate-200 text-slate-700">{tr('Non trattato')}</span>}
            <span className={`px-2.5 py-1 rounded text-xs font-semibold ${mandateTone(s)}`}>{mandateLabel(s)}</span>
          </>
        }
      />
      <div className="p-4 space-y-4 text-xs">
        <SupplierDivergences key={s.id} s={s} canManage={canManage} onChanged={onSaved} />
        {affiliations.length > 0 && (
          <Field label={tr('Regole di')} info={tr('Ogni livello tiene solo ciò che cambia da quello sopra: fornitore, agenzia con il suo modulo, modifiche a mano.')} className="max-w-md">
            <Select value={chosen?.key || ''} onChange={(e) => onRulesOf(e.target.value)}>
              <option value="">{s.hasRules ? tr('Fornitore (regole ufficiali)') : tr('Fornitore (nessuna regola)')}</option>
              {withModule.length > 0 && <optgroup label={tr('Agenzie con un modulo')}>{withModule.map(option)}</optgroup>}
              {others.length > 0 && <optgroup label={tr('Altri mandati')}>{others.map(option)}</optgroup>}
            </Select>
          </Field>
        )}
        <RuleLevel s={s} chosen={chosen} canManage={canManage} onEdit={() => onEdit({ kind: 'rules', s, affiliation: chosen })} onSaved={onSaved} />
        <div className="space-y-3 border-t border-line pt-4">
          <p className="text-slate-700">
            {s.mandate ? mandateDetail(s.mandate) : s.mandateToConfigure && affiliations.some((a) => a.hasRules) ? tr('Le regole ci sono già: per lavorare con questo fornitore registra il mandato.') : tr('Nessun mandato registrato per questo fornitore.')}{' '}
            <Link to="/fornitori/mandati" className="font-semibold text-brand underline">{tr('Apri i mandati')}</Link>
          </p>
          <SupplierContacts s={s} />
          {s.notes && <p className="text-slate-800 break-words"><b>{tr('Note')}</b>: {s.notes}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {canManage && <Button size="sm" onClick={() => onEdit({ kind: 'data', s })}><Pencil className="w-3.5 h-3.5" /> {tr('Modifica dati')}</Button>}
            <Button size="sm" onClick={() => onEdit({ kind: 'mandate', s })}><Handshake className="w-3.5 h-3.5" /> {tr('Configura rapporto')}</Button>
            {canManage && (
              <Button size="sm" loading={toggling} onClick={() => void toggleActive()}>
                <Power className="w-3.5 h-3.5" /> {s.isActive === false ? tr('Riattiva') : tr('Segna non trattato')}
              </Button>
            )}
            {canManage && (canMerge || s.canDelete) && (
              <Menu label={tr('Altre azioni')} variant="secondary" trigger={<>{tr('Altre azioni')} <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /></>}>
                {canMerge && <MenuItem onClick={() => onEdit({ kind: 'merge', s })} icon={<Merge className="w-4 h-4" aria-hidden="true" />}>{tr('Unisci a un altro fornitore')}</MenuItem>}
                {s.canDelete && <MenuItem danger onClick={onRemove} icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}>{tr('Elimina fornitore')}</MenuItem>}
              </Menu>
            )}
          </div>
          {canManage && <SupplierLogoEditor slug={s.slug} name={s.name} defaultSite={s.website} />}
          <RecordFiles owner="supplier" ownerId={s.id} canEdit={canManage} />
        </div>
      </div>
    </div>
  );
}
