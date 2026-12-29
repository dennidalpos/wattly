import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, ChevronDown, Merge, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { can } from '../../api/client';
import { RecordFiles } from '../../components/files/RecordFiles';
import { ModuleRules } from '../../components/suppliers/ModuleRules';
import { RuleDifferencesList } from '../../components/suppliers/RuleDifferencesList';
import { RuleSources } from '../../components/suppliers/RuleSources';
import { SupplierLogo } from '../../components/suppliers/SupplierLogo';
import { OtherSupplierLogos, SupplierLogoEditor } from '../../components/suppliers/SupplierLogoEditor';
import { Button, buttonClass, CardHeader, cardClass, EmptyState, Field, Menu, MenuItem, Notice, PageSkeleton, ScrollBox, SearchInput, Select } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { affiliationName, hasDifferences, type SupplierAffiliation } from '../../lib/affiliations';
import { fmtDate } from '../../lib/format';
import { describeRules } from '../../lib/supplier-rules';
import { onlyDifferences, withDifferences } from '@shared/supplier-rule-fields';
import { MergePanel, RulesPanel, SupplierContacts, SupplierPanel, useRemoveSupplier } from '../suppliers/forms';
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
 * L'indirizzo dice quale fornitore (`supplier` = nome breve, `fornitore` = numero) e di chi sono le regole (`affiliazione`, vuoto = generali).
 */
export function SuppliersPage() {
  const { user } = useAuth();
  const canManage = can(user, 'suppliers.manage');
  const { suppliers, loading, error, reload } = useMandateData();
  const [search, setSearch] = useState('');
  const [mandate, setMandate] = useState('');
  const [sort, setSort] = useState<'name' | 'total' | 'ko'>('total');
  const [panel, setPanel] = useState<Panel | null>(null);
  const [params, setParams] = useSearchParams();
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

  const shown = useMemo(() => {
    const text = search.trim().toLowerCase();
    return suppliers.filter((s) => (!mandate || (s.mandate?.status === 'ATTIVO') === (mandate === 'active')) && s.name.toLowerCase().includes(text))
      .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name, 'it') : sort === 'ko' ? b.stats.koCount - a.stats.koCount : b.stats.total - a.stats.total));
  }, [suppliers, mandate, search, sort]);

  if (loading) return <PageSkeleton />;
  // Dati non arrivati: lo dice la testata, con Riprova
  if (error && !suppliers.length) return null;
  const add = <Button variant="primary" onClick={() => setPanel({ kind: 'new' })}><Plus className="w-4 h-4" /> {tr('Nuovo fornitore')}</Button>;
  const closePanel = () => setPanel(null);
  return (
    <>
      {!selected ? (
        <div className={cardClass}>
          <CardHeader title={tr('Fornitori')} count={0} actions={canManage && <OtherSupplierLogos />} />
          <EmptyState title={tr('Nessun fornitore inserito.')} description={tr('Con chi lavori in modo diretto o tramite un\'agenzia.')} action={add} />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className={`${cardClass} overflow-hidden h-fit ${asked ? 'max-lg:hidden' : ''}`}>
            <CardHeader title={tr('Fornitori')} count={suppliers.length} info={tr('Elenco condiviso: un fornitore inserito da un agente è disponibile per tutti.')} actions={add} />
            <div className="p-3 border-b border-line bg-head space-y-2 text-xs">
              <SearchInput label={tr('Filtra fornitore...')} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('Filtra fornitore...')} />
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
              {canManage && <OtherSupplierLogos />}
            </div>
            <ScrollBox height="screen" className="divide-y divide-line">
              {shown.map((s) => <SupplierRow key={s.id} s={s} active={selected.id === s.id} onOpen={() => open(s.slug)} />)}
            </ScrollBox>
          </div>

          <div ref={detail} tabIndex={-1} className={`lg:col-span-2 min-w-0 space-y-2 scroll-mt-16 outline-none ${asked ? '' : 'max-lg:hidden'}`}>
            <Link to="/fornitori" className="lg:hidden inline-block text-xs font-semibold text-brand tap-link hover:underline">{tr('Tutti i fornitori')}</Link>
            <SupplierDetail s={selected} canManage={canManage} canMerge={suppliers.length > 1} rulesKey={params.get('affiliazione')}
              onRulesOf={(key) => setParams({ supplier: selected.slug, affiliazione: key }, { replace: true })} onEdit={setPanel} onRemove={() => void remove(selected)} onSaved={() => void reload()} />
          </div>
        </div>
      )}
      {(panel?.kind === 'new' || panel?.kind === 'data') && <SupplierPanel s={panel.kind === 'data' ? panel.s : null} onClose={closePanel} onSaved={(slug) => void saved(slug)} />}
      {panel?.kind === 'rules' && <RulesPanel s={panel.s} affiliation={panel.affiliation} onClose={closePanel} onSaved={() => void reload()} />}
      {panel?.kind === 'merge' && <MergePanel s={panel.s} others={suppliers.filter((x) => x.id !== panel.s.id).sort((a, b) => a.name.localeCompare(b.name, 'it'))} onClose={closePanel} onSaved={(slug) => void saved(slug)} />}
    </>
  );
}

function SupplierRow({ s, active, onOpen }: { s: Supplier; active: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} aria-current={active ? 'true' : undefined}
      className={`w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-slate-50 transition cursor-pointer focus-ring-inset ${active ? 'lg:bg-sky-50 lg:shadow-[inset_3px_0_0_var(--color-brand)]' : ''}`}>
      <SupplierLogo slug={s.slug} name={s.name} />
      <div className="flex-1 min-w-0">
        <div className="font-semibold text-sm text-slate-900 break-words">{s.name}</div>
        <div className="text-xs text-muted">{mandateLabel(s)}</div>
        {s.rulesOrigin && s.rulesOrigin.state !== 'ON' && <div className="text-xs text-amber-800">{s.rulesOrigin.state === 'DROPPED' ? tr('Non più nel suo modulo') : s.rulesOrigin.state === 'PROBLEM' ? tr('Il suo modulo non funziona') : tr('Modulo spento')}</div>}
        {s.sources.newer && <div className="text-xs font-medium text-amber-800">{tr('Regole da ricontrollare')}</div>}
      </div>
      <div className="text-right text-xs">
        <div className="font-semibold text-slate-800">{tr('{{total}} prat.', { total: s.stats.total })}</div>
        {s.stats.koCount > 0 && <div className="text-xs text-rose-700 font-medium">{tr('{{koCount}} KO', { koCount: s.stats.koCount })}</div>}
        {s.cte && s.cte.expired > 0 && (
          <div title={tr('CTE scadute in Modulistica')} className="mt-0.5 inline-block px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-xs font-semibold">{tr('{{expired}} CTE scadute', { expired: s.cte.expired })}</div>
        )}
        {s.cte && s.cte.expiring > 0 && (
          <div title={tr('CTE in scadenza entro 30 giorni')} className="mt-0.5 inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-semibold">{tr('{{expiring}} in scadenza', { expiring: s.cte.expiring })}</div>
        )}
      </div>
    </button>
  );
}

/** Un fornitore: dati, documenti e regole, generali o di un'agenzia (`rulesKey`; null = non ancora scelto). */
function SupplierDetail({ s, canManage, canMerge, rulesKey, onRulesOf, onEdit, onRemove, onSaved }: {
  s: Supplier; canManage: boolean; canMerge: boolean; rulesKey: string | null;
  onRulesOf: (key: string) => void; onEdit: (panel: Panel) => void; onRemove: () => void; onSaved: () => void;
}) {
  // Senza agenzie e senza regole o zone proprie non c'è niente da scegliere
  const affiliations = s.affiliations.some((a) => a.key !== 'diretti' || a.ownZones || Object.keys(a.differences).length > 0) ? s.affiliations : [];
  // Chi vende il fornitore in un modo solo vede le sue regole; chi le gestisce parte dalle generali
  const byDefault = !canManage && affiliations.length === 1 ? affiliations[0].key : '';
  const chosen = affiliations.find((a) => a.key === (rulesKey ?? byDefault)) || null;
  const r: Record<string, any> = chosen ? withDifferences(s.rules, chosen.differences) : s.rules;
  const generalLines = new Set(describeRules(s.rules).flatMap((sec) => sec.lines.map((l) => `${sec.title}|${l.label}|${l.value}`)));
  const changed = onlyDifferences(s.rules, chosen?.differences || {});
  const mark = <span className="ml-1.5 inline-block rounded bg-amber-100 px-1.5 text-xs font-semibold text-amber-900">{tr('diversa')}</span>;
  return (
    <div className={cardClass}>
      <CardHeader
        title={s.name}
        actions={
          <>
            <Link to={`/offerte?supplier=${s.slug}`} className={buttonClass('secondary', 'xs')}><BookOpen className="w-3.5 h-3.5" /> {tr('Documenti e CTE')}</Link>
            <Link to={`/offerte/verifica?supplier=${s.slug}`} className={buttonClass('secondary', 'xs')}><ShieldCheck className="w-3.5 h-3.5" /> {tr('Verifica')}</Link>
            <span className={`px-2.5 py-1 rounded text-xs font-semibold ${mandateTone(s)}`}>{mandateLabel(s)}</span>
          </>
        }
      />
      <div className="p-4 space-y-4 text-xs">
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => onEdit({ kind: 'rules', s, affiliation: chosen })}><Pencil className="w-3.5 h-3.5" /> {tr('Modifica regole')}</Button>
            <Button size="sm" onClick={() => onEdit({ kind: 'data', s })}><Pencil className="w-3.5 h-3.5" /> {tr('Modifica dati')}</Button>
            {(canMerge || s.canDelete) && (
              <Menu label={tr('Altre azioni')} variant="secondary" trigger={<>{tr('Altre azioni')} <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /></>}>
                {canMerge && <MenuItem onClick={() => onEdit({ kind: 'merge', s })} icon={<Merge className="w-4 h-4" aria-hidden="true" />}>{tr('Unisci a un altro fornitore')}</MenuItem>}
                {s.canDelete && <MenuItem danger onClick={onRemove} icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}>{tr('Elimina fornitore')}</MenuItem>}
              </Menu>
            )}
          </div>
        )}
        <SupplierContacts s={s} />
        {canManage && <SupplierLogoEditor slug={s.slug} name={s.name} />}
        <div className="space-y-2 pb-3 border-b border-line">
          <RuleSources sources={s.sources} />
          {s.rulesOrigin && <ModuleRules key={s.id} s={s} origin={s.rulesOrigin} onSaved={onSaved} />}
          <p className="text-slate-700">
            {s.mandate ? mandateDetail(s.mandate) : s.mandateToConfigure ? tr('Le regole ci sono già: per lavorare con questo fornitore registra il mandato.') : tr('Nessun mandato registrato per questo fornitore.')}{' '}
            <Link to="/fornitori/mandati" className="font-semibold text-brand underline">{tr('Apri i mandati')}</Link>
          </p>
        </div>
        <RecordFiles owner="supplier" ownerId={s.id} canEdit={canManage} />
        {affiliations.length > 0 && (
          <div className="space-y-2">
            <Field label={tr('Regole di')} className="w-72 max-w-full">
              <Select value={chosen?.key || ''} onChange={(e) => onRulesOf(e.target.value)}>
                <option value="">{tr('Generali')}</option>
                {affiliations.map((a) => <option key={a.key} value={a.key}>{hasDifferences(a, s.rules) ? tr('{{name}} (con differenze)', { name: affiliationName(a) }) : affiliationName(a)}</option>)}
              </Select>
            </Field>
            {chosen && !hasDifferences(chosen, s.rules) && <p className="text-muted">{tr('Nessuna differenza: valgono le regole generali.')}</p>}
            {chosen && hasDifferences(chosen, s.rules) && (
              <Notice role="note" tone="warning" title={tr('Cosa cambia rispetto alle regole generali')}>
                <RuleDifferencesList general={s.rules} affiliation={chosen} className="mt-1.5" />
              </Notice>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-6 gap-y-4">
          {describeRules(r).map((sec) => (
            <section key={sec.title}>
              <h3 className="font-semibold text-slate-900 mb-1">{sec.title}</h3>
              <dl className="divide-y divide-line">
                {sec.lines.map((l) => (
                  <div key={l.label} className="grid grid-cols-[9.5rem_1fr] gap-2 py-1">
                    <dt className="text-muted">{l.label}</dt>
                    <dd className={`font-medium break-words ${l.tone === 'stop' ? 'text-rose-700' : 'text-slate-800'}`}>{l.value}{chosen && !generalLines.has(`${sec.title}|${l.label}|${l.value}`) && mark}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          {(r.borderlineNotes?.length > 0 || s.notes) && (
            <section>
              <h3 className="font-semibold text-slate-900 mb-1">{tr('Casi particolari e note')}{'borderlineNotes' in changed && mark}</h3>
              <ul className="list-disc pl-4 space-y-1 text-slate-800">
                {(r.borderlineNotes || []).map((n: string) => <li key={n}>{tr(n).replaceAll('->', '→')}</li>)}
                {s.notes && <li>{s.notes}</li>}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
