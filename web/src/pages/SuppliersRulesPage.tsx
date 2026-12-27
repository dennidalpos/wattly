import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, Building2, ChevronDown, Merge, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { api, can } from '../api/client';
import { RecordFiles } from '../components/files/RecordFiles';
import { SupplierLogo } from '../components/suppliers/SupplierLogo';
import { OtherSupplierLogos, SupplierLogoEditor } from '../components/suppliers/SupplierLogoEditor';
import { useAuth } from '../context/AuthContext';
import { RuleDifferencesList } from '../components/suppliers/RuleDifferencesList';
import { ModuleRules, type RulesOrigin } from '../components/suppliers/ModuleRules';
import { RuleSources, type RuleSourcesInfo } from '../components/suppliers/RuleSources';
import { fmtDate } from '../lib/format';
import { onlyDifferences, withDifferences } from '@shared/supplier-rule-fields';
import { affiliationName, hasDifferences, type SupplierAffiliation } from '../lib/affiliations';
import { describeRules } from '../lib/supplier-rules';
import { tr } from '../i18n';
import { Button, Field, SearchInput, Select, CardHeader, cardClass, buttonClass, LoadError, Menu, MenuItem, Notice, ScrollBox } from '../components/ui';
import { MergePanel, RulesPanel, SupplierContacts, SupplierPanel, useRemoveSupplier } from './suppliers/forms';

type MandateStatus = 'ATTIVO' | 'NON_INIZIATO' | 'SOSPESO' | 'SCADUTO' | 'CESSATO';
interface SupplierMandate { status: MandateStatus; agencyName: string | null; userName: string | null; startDate: string | null; endDate: string | null }

interface SupplierRow {
  id: number;
  slug: string;
  name: string;
  /** Dal mandato registrato in Mandati e portali; null se non c'è. */
  mandate: SupplierMandate | null;
  /** Fornitore precaricato per cui non è ancora stato registrato un mandato. */
  mandateToConfigure: boolean;
  sources: RuleSourcesInfo;
  /** Modulo da cui vengono le regole; null se scritte a mano o per chi non le gestisce */
  rulesOrigin: RulesOrigin | null;
  /** Affiliazioni che l'utente può leggere, con ciò che cambia rispetto a `rules`, che sono le regole generali */
  affiliations: SupplierAffiliation[];
  notes: string | null;
  partitaIva: string | null;
  referente: string | null;
  email: string | null;
  pec: string | null;
  telefono: string | null;
  rules: Record<string, any>;
  rulesVersion: string;
  stats: { total: number; koCount: number; okCount: number };
  cte?: { expired: number; expiring: number; total: number };
}

const MANDATE_LABELS: Record<MandateStatus, string> = {
  ATTIVO: tr('Mandato attivo'),
  NON_INIZIATO: tr('Mandato non ancora iniziato'),
  SOSPESO: tr('Mandato sospeso'),
  SCADUTO: tr('Mandato scaduto'),
  CESSATO: tr('Mandato cessato')
};
const mandateLabel = ({ mandate: m, mandateToConfigure }: SupplierRow) => (m ? MANDATE_LABELS[m.status] : mandateToConfigure ? tr('Mandato da configurare') : tr('Nessun mandato'));
const mandateTone = ({ mandate: m }: SupplierRow) => (m?.status === 'ATTIVO' ? 'bg-emerald-100 text-emerald-800' : m && m.status !== 'CESSATO' ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-700');

/** Con chi e in quali date vale il mandato. */
function mandateDetail(m: SupplierMandate): string {
  return [
    m.agencyName ? tr('Tramite {{name}}', { name: m.agencyName }) : tr('Diretto con il fornitore'),
    m.userName,
    m.startDate && tr('dal {{date}}', { date: fmtDate(m.startDate) }),
    m.endDate ? tr('fino al {{date}}', { date: fmtDate(m.endDate) }) : tr('senza scadenza indicata')
  ].filter(Boolean).join(' · ');
}

export function SuppliersRulesPage() {
  const { user } = useAuth();
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [selected, setSelected] = useState<SupplierRow | null>(null);
  const [error, setError] = useState('');
  const [supSearch, setSupSearch] = useState('');
  const [supMandate, setSupMandate] = useState('');
  const [supSort, setSupSort] = useState<'name' | 'total' | 'ko'>('total');
  const [panel, setPanel] = useState<'new' | 'data' | 'rules' | 'merge' | null>(null);
  const [params, setParams] = useSearchParams();
  const canManage = can(user, 'suppliers.manage');
  /** Regole aperte per un fornitore: di un'affiliazione, o generali con `key` vuoto */
  const [rulesOf, setRulesOf] = useState<{ id: number; key: string } | null>(null);
  /** Apre un fornitore e lo tiene nell'indirizzo: si ritrova tornando indietro o ricaricando. */
  const open = (s: SupplierRow) => { setSelected(s); setParams({ supplier: s.slug }, { replace: true }); };
  /** Fornitore chiesto dall'indirizzo: su schermi stretti l'elenco sta sopra, si scende alle sue regole */
  const [asked, setAsked] = useState<number | null>(null);
  const detail = useRef<HTMLDivElement>(null);
  useEffect(() => { if (asked && window.matchMedia('(max-width: 1023px)').matches) detail.current?.scrollIntoView(); }, [asked]);
  /** Apre il fornitore indicato o, senza, quello dell'indirizzo: `fornitore` è il numero, `supplier` il nome breve usato dalle altre pagine. */
  const load = (openId?: number) => {
    const named = (s: SupplierRow) => (openId ? s.id === openId : s.id === Number(params.get('fornitore')) || s.slug === params.get('supplier'));
    api<{ suppliers: SupplierRow[] }>('/api/suppliers').then((r) => {
      setSuppliers(r.suppliers);
      // Apre il primo dell'elenco come ordinato in pagina: quello con più pratiche
      const found = r.suppliers.find(named);
      if (openId && found) open(found);
      else setSelected(found || [...r.suppliers].sort((a, b) => b.stats.total - a.stats.total)[0] || null);
      if (!openId) setAsked(found?.id ?? null);
      // Dallo spazio di un'affiliazione: si aprono le sue regole
      if (!openId && found && params.get('affiliazione')) setRulesOf({ id: found.id, key: params.get('affiliazione')! });
      setError('');
    }).catch((e) => setError((e as Error).message));
  };
  useEffect(() => load(), []); // eslint-disable-line react-hooks/exhaustive-deps -- il fornitore nell'indirizzo si apre una volta sola

  const remove = useRemoveSupplier(() => load());

  const filteredSuppliers = useMemo(() => {
    const list = suppliers.filter((s) => {
      if (supMandate && (s.mandate?.status === 'ATTIVO') !== (supMandate === 'active')) return false;
      if (supSearch.trim() && !s.name.toLowerCase().includes(supSearch.trim().toLowerCase())) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (supSort === 'name') return a.name.localeCompare(b.name, 'it');
      if (supSort === 'ko') return b.stats.koCount - a.stats.koCount;
      return b.stats.total - a.stats.total;
    });
  }, [suppliers, supMandate, supSearch, supSort]);

  // Senza agenzie e senza regole o zone proprie non c'è niente da scegliere
  const affiliations = selected?.affiliations.some((a) => a.key !== 'diretti' || a.ownZones || Object.keys(a.differences).length > 0) ? selected.affiliations : [];
  // Chi vende il fornitore in un modo solo vede le sue regole; chi le gestisce parte dalle generali
  const byDefault = !canManage && affiliations.length === 1 ? affiliations[0].key : '';
  const chosenKey = rulesOf && rulesOf.id === selected?.id ? rulesOf.key : byDefault;
  const chosen = affiliations.find((a) => a.key === chosenKey) || null;
  const general = selected?.rules || {};
  const r: Record<string, any> = chosen ? withDifferences(general, chosen.differences) : general;
  const generalLines = new Set(describeRules(general).flatMap((sec) => sec.lines.map((l) => `${sec.title}|${l.label}|${l.value}`)));
  const changed = onlyDifferences(general, chosen?.differences || {});
  const mark = <span className="ml-1.5 inline-block rounded bg-amber-100 px-1.5 text-xs font-semibold text-amber-900">{tr('diversa')}</span>;
  if (error) return <LoadError message={error} onRetry={() => load()} />;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className={`${cardClass} overflow-hidden h-fit`}>
          <div className="p-3 border-b border-line bg-head space-y-2 text-xs">
            <Button variant="primary" className="w-full" onClick={() => setPanel('new')}><Plus className="w-4 h-4" /> {tr('Nuovo fornitore')}</Button>
            <SearchInput label={tr('Filtra fornitore...')}
                value={supSearch}
                onChange={(e) => setSupSearch(e.target.value)}
                placeholder={tr('Filtra fornitore...')}
              />
            <div className="grid grid-cols-2 gap-2">
              <Select aria-label={tr('Mandato')} value={supMandate} onChange={(e) => setSupMandate(e.target.value)} className="w-auto">
                <option value="">{tr('Tutti i fornitori')}</option>
                <option value="active">{tr('Con mandato attivo')}</option>
                <option value="none">{tr('Senza mandato attivo')}</option>
              </Select>
              <Select aria-label={tr('Ordina per')} value={supSort} onChange={(e) => setSupSort(e.target.value as typeof supSort)} className="w-auto">
                <option value="total">{tr('Ordina: Pratiche')}</option>
                <option value="name">{tr('Ordina: Nome A-Z')}</option>
                <option value="ko">{tr('Ordina: Più KO')}</option>
              </Select>
            </div>
            {canManage && <OtherSupplierLogos />}
          </div>

          <ScrollBox height="screen" className="divide-y divide-line">
            {filteredSuppliers.map((s) => (
              <button
                key={s.id}
                onClick={() => open(s)}
                aria-current={selected?.id === s.id ? 'true' : undefined}
                className={`w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-slate-50 transition cursor-pointer ${
                  selected?.id === s.id ? 'bg-sky-50 shadow-[inset_3px_0_0_var(--color-brand)]' : ''
                }`}
              >
                <SupplierLogo slug={s.slug} name={s.name} />
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-sm text-slate-900">{s.name}</div>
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
            ))}
          </ScrollBox>
        </div>

        {selected && (
          <div ref={detail} className="lg:col-span-2 space-y-5 scroll-mt-16">
            <div className={cardClass}>
              <CardHeader
                title={selected.name}
                actions={
                  <>
                    <Link to={`/mandati/fornitori?supplier=${selected.slug}`} className={buttonClass('secondary', 'xs')}>
                      <Building2 className="w-3.5 h-3.5" /> {tr('Dati del fornitore')}
                    </Link>
                    <Link to={`/offerte/modulistica?supplier=${selected.slug}`} className={buttonClass('secondary', 'xs')}>
                      <BookOpen className="w-3.5 h-3.5" /> {tr('Offerte e CTE')}
                    </Link>
                    <Link to={`/offerte/verifica?supplier=${selected.slug}`} className={buttonClass('secondary', 'xs')}>
                      <ShieldCheck className="w-3.5 h-3.5" /> {tr('Verifica prima della firma')}
                    </Link>
                    <span className={`px-2.5 py-1 rounded text-xs font-semibold ${mandateTone(selected)}`}>{mandateLabel(selected)}</span>
                  </>
                }
              />
              <div className="p-4 space-y-4 text-xs">
                {canManage && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" onClick={() => setPanel('rules')}><Pencil className="w-3.5 h-3.5" /> {tr('Modifica regole')}</Button>
                    <Button size="sm" onClick={() => setPanel('data')}><Pencil className="w-3.5 h-3.5" /> {tr('Modifica dati')}</Button>
                    <Menu label={tr('Altre azioni')} variant="secondary" trigger={<>{tr('Altre azioni')} <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /></>}>
                      <MenuItem onClick={() => setPanel('merge')} icon={<Merge className="w-4 h-4" aria-hidden="true" />}>{tr('Unisci a un altro fornitore')}</MenuItem>
                      <MenuItem danger onClick={() => void remove(selected)} icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}>{tr('Elimina fornitore')}</MenuItem>
                    </Menu>
                  </div>
                )}
                <SupplierContacts s={selected} />
                {canManage && <SupplierLogoEditor slug={selected.slug} name={selected.name} />}
                <div className="space-y-2 pb-3 border-b border-line">
                  <RuleSources sources={selected.sources} />
                  {selected.rulesOrigin && <ModuleRules key={selected.id} s={selected} origin={selected.rulesOrigin} onSaved={load} />}
                  <p className="text-slate-700">
                    {selected.mandate ? mandateDetail(selected.mandate) : selected.mandateToConfigure ? tr('Le regole ci sono già: per lavorare con questo fornitore registra il mandato.') : tr('Nessun mandato registrato per questo fornitore.')}{' '}
                    <Link to="/mandati/mandati" className="font-semibold text-brand underline">{tr('Apri i mandati')}</Link>
                  </p>
                </div>
                <RecordFiles owner="supplier" ownerId={selected.id} canEdit={canManage} />
                {affiliations.length > 0 && (
                  <div className="space-y-2">
                    <Field label={tr('Regole di')} className="w-72 max-w-full">
                      <Select value={chosen?.key || ''} onChange={(e) => setRulesOf({ id: selected.id, key: e.target.value })}>
                        <option value="">{tr('Generali')}</option>
                        {affiliations.map((a) => <option key={a.key} value={a.key}>{hasDifferences(a, general) ? tr('{{name}} (con differenze)', { name: affiliationName(a) }) : affiliationName(a)}</option>)}
                      </Select>
                    </Field>
                    {chosen && !hasDifferences(chosen, general) && <p className="text-muted">{tr('Nessuna differenza: valgono le regole generali.')}</p>}
                    {chosen && hasDifferences(chosen, general) && (
                      <Notice role="note" tone="warning" title={tr('Cosa cambia rispetto alle regole generali')}>
                        <RuleDifferencesList general={general} affiliation={chosen} className="mt-1.5" />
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
                  {(r.borderlineNotes?.length > 0 || selected.notes) && (
                    <section>
                      <h3 className="font-semibold text-slate-900 mb-1">{tr('Casi particolari e note')}{'borderlineNotes' in changed && mark}</h3>
                      <ul className="list-disc pl-4 space-y-1 text-slate-800">
                        {(r.borderlineNotes || []).map((n: string) => <li key={n}>{tr(n).replaceAll('->', '→')}</li>)}
                        {selected.notes && <li>{selected.notes}</li>}
                      </ul>
                    </section>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
      {panel === 'new' && <SupplierPanel s={null} onClose={() => setPanel(null)} onSaved={load} />}
      {selected && panel === 'data' && <SupplierPanel key={selected.id} s={selected} onClose={() => setPanel(null)} onSaved={load} />}
      {selected && panel === 'rules' && <RulesPanel key={`${selected.id}-${chosen?.key}`} s={selected} affiliation={chosen} onClose={() => setPanel(null)} onSaved={load} />}
      {selected && panel === 'merge' && <MergePanel key={selected.id} s={selected} others={suppliers.filter((x) => x.id !== selected.id).sort((a, b) => a.name.localeCompare(b.name))} onClose={() => setPanel(null)} onSaved={load} />}
    </div>
  );
}
