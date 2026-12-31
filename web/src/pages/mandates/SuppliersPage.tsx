import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, ChevronDown, Ellipsis, Images, ListChecks, Merge, Pencil, Plus, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import { can } from '../../api/client';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { RecordFiles } from '../../components/files/RecordFiles';
import { ModuleRules } from '../../components/suppliers/ModuleRules';
import { RuleSources, toRecheck } from '../../components/suppliers/RuleSources';
import { SupplierLogo, useOtherSuppliers } from '../../components/suppliers/SupplierLogo';
import { OtherSupplierLogosPanel, SupplierLogoEditor } from '../../components/suppliers/SupplierLogoEditor';
import { Button, buttonClass, CardHeader, cardClass, EmptyState, Field, Menu, MenuItem, PageSkeleton, ScrollBox, SearchInput, Select } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { affiliationName, changesFrom, rulesInForce, type SupplierAffiliation } from '../../lib/affiliations';
import { fmtDate } from '../../lib/format';
import { describeRules } from '../../lib/supplier-rules';
import { MergePanel, RulesPanel, SupplierContacts, SupplierPanel, useRemoveSupplier } from './supplier-forms';
import { SupplierCatalogPanel } from './SupplierCatalogPanel';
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
type Panel = { kind: 'new' } | { kind: 'data' | 'merge'; s: Supplier } | { kind: 'rules'; s: Supplier; affiliation: SupplierAffiliation | null };

/**
 * Fornitori e agenzie → Fornitori: a sinistra l'elenco, a destra il fornitore scelto con recapiti, documenti e regole; sul telefono uno alla volta.
 * L'indirizzo dice quale fornitore (`supplier` = nome breve, `fornitore` = numero) e di chi sono le regole (`affiliazione`, vuoto = del fornitore).
 */
export function SuppliersPage() {
  const { user } = useAuth();
  const canManage = can(user, 'suppliers.manage');
  const { suppliers, loading, error, reload } = useMandateData();
  const [search, setSearch] = useState('');
  const [mandate, setMandate] = useState('');
  const [agency, setAgency] = useState('');
  const [sort, setSort] = useState<'name' | 'total' | 'ko'>('total');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [logosOpen, setLogosOpen] = useState(false);
  const otherLogos = useOtherSuppliers().length;
  const [panel, setPanel] = useState<Panel | null>(null);
  const [params, setParams] = useSearchParams();
  // I primi passi aprono qui l'elenco ufficiale
  const [catalogOpen, setCatalogOpen] = useState(params.get('elenco') === '1');
  const asked = suppliers.find((s) => s.id === Number(params.get('fornitore')) || s.slug === params.get('supplier'));
  // Senza una scelta si vede quello con più pratiche; sul telefono solo l'elenco
  const selected = asked || [...suppliers].sort((a, b) => b.stats.total - a.stats.total)[0];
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
  const shown = useMemo(() => {
    const text = search.trim().toLowerCase();
    return suppliers.filter((s) => (!agency || s.affiliations.some((a) => a.key === agency)) && (!mandate || (s.mandate?.status === 'ATTIVO') === (mandate === 'active')) && s.name.toLowerCase().includes(text))
      .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name, 'it') : sort === 'ko' ? b.stats.koCount - a.stats.koCount : b.stats.total - a.stats.total));
  }, [suppliers, agency, mandate, search, sort]);

  if (loading) return <PageSkeleton />;
  // Dati non arrivati: lo dice la testata, con Riprova
  if (error && !suppliers.length) return null;
  const add = <Button variant="primary" onClick={() => setPanel({ kind: 'new' })}><Plus className="w-4 h-4" /> {tr('Nuovo fornitore')}</Button>;
  const catalog = <Button size="xs" onClick={() => setCatalogOpen(true)}><ListChecks className="w-3.5 h-3.5" /> {tr('Elenco ufficiale')}</Button>;
  const logosLabel = tr('Loghi di altri fornitori ({{n}})', { n: otherLogos });
  // A filtri chiusi il numero sul pulsante dice perché mancano fornitori
  const active = [agency, mandate].filter(Boolean).length;
  const closePanel = () => setPanel(null);
  return (
    <>
      <Breadcrumbs onlyExplicit currentLabel={selected ? selected.name : tr('Fornitori')} />
      {!selected ? (
        <div className={cardClass}>
          <CardHeader title={tr('Fornitori')} count={0} actions={canManage && otherLogos > 0 && <Button size="xs" onClick={() => setLogosOpen(true)}>{logosLabel}</Button>} />
          <EmptyState title={tr('Nessun fornitore inserito.')} description={tr('Con chi lavori in modo diretto o tramite un\'agenzia.')} action={<div className="flex flex-wrap justify-center gap-2">{catalog}{add}</div>} />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className={`${cardClass} overflow-hidden h-fit ${asked ? 'max-lg:hidden' : ''}`}>
            <CardHeader title={tr('Fornitori')} count={suppliers.length} info={tr('Elenco condiviso: un fornitore inserito da un agente è disponibile per tutti.')} actions={add} />
            <div className="p-3 border-b border-line bg-head space-y-2 text-xs">
              <div className="flex items-center gap-1.5">
                <SearchInput className="flex-1 min-w-0" label={tr('Filtra fornitore...')} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('Filtra fornitore...')} />
                <Button onClick={() => setFiltersOpen(!filtersOpen)} aria-expanded={filtersOpen} aria-controls="supplier-filters" icon={<SlidersHorizontal className="w-3.5 h-3.5" />}>
                  {active ? tr('Filtri ({{n}})', { n: active }) : tr('Filtri')}
                </Button>
                <Menu label={tr('Elenco ufficiale e loghi')} trigger={<Ellipsis className="w-4 h-4" />}>
                  <MenuItem icon={<ListChecks className="w-4 h-4" />} onClick={() => setCatalogOpen(true)}>{tr('Elenco ufficiale')}</MenuItem>
                  {canManage && otherLogos > 0 && <MenuItem icon={<Images className="w-4 h-4" />} onClick={() => setLogosOpen(true)}>{logosLabel}</MenuItem>}
                </Menu>
              </div>
              <div id="supplier-filters" hidden={!filtersOpen} className="space-y-2">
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
            <ScrollBox height="screen" className="divide-y divide-line">
              {shown.length === 0 && <EmptyState title={tr('Nessun fornitore con questi filtri')} />}
              {shown.map((s) => <SupplierRow key={s.id} s={s} active={selected.id === s.id} onOpen={() => open(s.slug)} />)}
            </ScrollBox>
          </div>

          <div ref={detail} tabIndex={-1} className={`lg:col-span-2 min-w-0 space-y-2 scroll-mt-bar outline-none ${asked ? '' : 'max-lg:hidden'}`}>
            <Link to="/fornitori" className="lg:hidden inline-block text-xs font-semibold text-brand tap-link hover:underline">{tr('Tutti i fornitori')}</Link>
            <SupplierDetail s={selected} canManage={canManage} canMerge={suppliers.length > 1} rulesKey={params.get('affiliazione')}
              onRulesOf={(key) => setParams({ supplier: selected.slug, affiliazione: key }, { replace: true })} onEdit={setPanel} onRemove={() => void remove(selected)} onSaved={() => void reload()} />
          </div>
        </div>
      )}
      <OtherSupplierLogosPanel open={logosOpen} onClose={() => setLogosOpen(false)} />
      {catalogOpen && <SupplierCatalogPanel onClose={() => setCatalogOpen(false)} onChanged={() => void reload()} />}
      {(panel?.kind === 'new' || panel?.kind === 'data') && <SupplierPanel s={panel.kind === 'data' ? panel.s : null} onClose={closePanel} onSaved={(slug) => void saved(slug)} />}
      {panel?.kind === 'rules' && <RulesPanel s={panel.s} affiliation={panel.affiliation} onClose={closePanel} onSaved={() => void reload()} />}
      {panel?.kind === 'merge' && <MergePanel s={panel.s} others={suppliers.filter((x) => x.id !== panel.s.id).sort((a, b) => a.name.localeCompare(b.name, 'it'))} onClose={closePanel} onSaved={(slug) => void saved(slug)} />}
    </>
  );
}

/** Agenzie con cui si vende: le prime due per nome, delle altre il numero. */
function agencyNames(s: Supplier): string {
  const names = s.affiliations.filter((a) => a.key !== 'diretti').map(affiliationName);
  return names.length > 3 ? tr('{{names}} e altre {{n}}', { names: names.slice(0, 2).join(' · '), n: names.length - 2 }) : names.join(' · ');
}

function SupplierRow({ s, active, onOpen }: { s: Supplier; active: boolean; onOpen: () => void }) {
  const levels = [s, ...s.affiliations];
  const stopped = levels.map((l) => l.rulesOrigin).find((o) => o && o.state !== 'ON');
  return (
    <button type="button" onClick={onOpen} aria-current={active ? 'true' : undefined}
      className={`w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-slate-50 transition cursor-pointer focus-ring-inset ${active ? 'lg:bg-sky-50 lg:shadow-[inset_3px_0_0_var(--color-brand)]' : ''}`}>
      <SupplierLogo slug={s.slug} name={s.name} />
      <div className="flex-1 min-w-0">
        <div className="font-semibold text-sm text-slate-900 break-words">{s.name}</div>
        <div className="text-xs text-muted">{mandateLabel(s)}</div>
        {agencyNames(s) && <div className="text-xs text-muted break-words">{agencyNames(s)}</div>}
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
  );
}

/** Livello di regole scelto: il fornitore stesso o un'affiliazione. Fonti, origine, zone e regole seguono la scelta. */
function RuleLevel({ s, chosen, canManage, onEdit, onSaved }: { s: Supplier; chosen: SupplierAffiliation | null; canManage: boolean; onEdit: () => void; onSaved: () => void }) {
  const level = chosen ?? s;
  const r = (chosen ? rulesInForce(chosen) : s.rules) as Record<string, any>;
  const linesOf = (rules: object) => new Set(describeRules(rules).flatMap((sec) => sec.lines.map((l) => `${sec.title}|${l.label}|${l.value}`)));
  const [ofSupplier, underHand] = [linesOf(s.rules), linesOf(chosen ? chosen.base : s.rules)];
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
  /** Da quale livello arriva una voce: sul livello di un modulo si evidenziano solo le eccezioni (a mano / dal fornitore). */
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
        <EmptyState title={tr('Nessuna regola registrata')}
          description={chosen ? tr('Né il fornitore né {{name}} hanno regole: la verifica non può dire se una pratica va bene.', { name: affiliationName(chosen) }) : tr('Qui vanno le regole ufficiali del fornitore. Finché mancano valgono solo quelle dell\'agenzia o del mandato.')}
          action={canManage && <Button variant="primary" onClick={onEdit}><Pencil className="w-4 h-4" /> {tr('Modifica regole')}</Button>} />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-6 gap-y-4">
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

/** Un fornitore: prima di chi sono le regole (`rulesKey`; null = non ancora scelto) e le regole, poi dati e documenti. */
function SupplierDetail({ s, canManage, canMerge, rulesKey, onRulesOf, onEdit, onRemove, onSaved }: {
  s: Supplier; canManage: boolean; canMerge: boolean; rulesKey: string | null;
  onRulesOf: (key: string) => void; onEdit: (panel: Panel) => void; onRemove: () => void; onSaved: () => void;
}) {
  // Senza agenzie e senza regole o zone proprie non c'è niente da scegliere
  const affiliations = s.affiliations.some((a) => a.key !== 'diretti' || a.ownZones || Object.keys(a.differences).length > 0) ? s.affiliations : [];
  // Chi vende il fornitore in un modo solo vede le sue regole; senza regole del fornitore si parte da chi ne ha, prima i propri mandati
  const written = affiliations.filter((a) => a.hasRules);
  const byDefault = !canManage && affiliations.length === 1 ? affiliations[0].key : s.hasRules ? '' : (written.find((a) => a.own) || written[0])?.key ?? '';
  const chosen = affiliations.find((a) => a.key === (rulesKey ?? byDefault)) || null;
  const option = (a: SupplierAffiliation) => <option key={a.key} value={a.key}>{a.hasRules ? affiliationName(a) : tr('{{name}} (nessuna regola)', { name: affiliationName(a) })}</option>;
  const [withModule, others] = [affiliations.filter((a) => a.fromModule), affiliations.filter((a) => !a.fromModule)];
  return (
    <div className={cardClass}>
      <CardHeader
        title={s.name}
        actions={
          <>
            <Link to={`/offerte?supplier=${s.slug}`} className={buttonClass('secondary', 'xs')}><BookOpen className="w-3.5 h-3.5" /> {tr('Documenti e CTE')}</Link>
            <Link to={`/pratiche/verifica?supplier=${s.slug}`} className={buttonClass('secondary', 'xs')}><ShieldCheck className="w-3.5 h-3.5" /> {tr('Zone servite')}</Link>
            <span className={`px-2.5 py-1 rounded text-xs font-semibold ${mandateTone(s)}`}>{mandateLabel(s)}</span>
          </>
        }
      />
      <div className="p-4 space-y-4 text-xs">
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
          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => onEdit({ kind: 'data', s })}><Pencil className="w-3.5 h-3.5" /> {tr('Modifica dati')}</Button>
              {(canMerge || s.canDelete) && (
                <Menu label={tr('Altre azioni')} variant="secondary" trigger={<>{tr('Altre azioni')} <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /></>}>
                  {canMerge && <MenuItem onClick={() => onEdit({ kind: 'merge', s })} icon={<Merge className="w-4 h-4" aria-hidden="true" />}>{tr('Unisci a un altro fornitore')}</MenuItem>}
                  {s.canDelete && <MenuItem danger onClick={onRemove} icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}>{tr('Elimina fornitore')}</MenuItem>}
                </Menu>
              )}
            </div>
          )}
          {canManage && <SupplierLogoEditor slug={s.slug} name={s.name} />}
          <RecordFiles owner="supplier" ownerId={s.id} canEdit={canManage} />
        </div>
      </div>
    </div>
  );
}
