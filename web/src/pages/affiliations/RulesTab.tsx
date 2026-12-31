import { Link } from 'react-router-dom';
import { can } from '../../api/client';
import { RuleDifferencesList } from '../../components/suppliers/RuleDifferencesList';
import { SupplierLogo } from '../../components/suppliers/SupplierLogo';
import { useAuth } from '../../context/AuthContext';
import { useFromHere } from '../../context/NavigationTrailContext';
import { originName } from '../../context/ScopeContext';
import { buttonClass, CardHeader, cardClass, EmptyState } from '../../components/ui';
import { hasDifferences } from '../../lib/affiliations';
import { useMandateData } from '../mandates/data';
import type { AffiliationRow } from './data';
import { tr } from '../../i18n';

/** Fornitori di un'affiliazione e cosa cambia rispetto alle loro regole. */
export function RulesTab({ a }: { a: AffiliationRow }) {
  const { user } = useAuth();
  const fromHere = useFromHere();
  const { suppliers } = useMandateData();
  // Un'agenzia senza elenco vale per tutti i fornitori
  const everyone = a.kind === 'agenzia' && a.anySupplier;
  const canReadAll = can(user, 'mandates.manage') || can(user, 'suppliers.manage');
  const rows = suppliers.map((s) => ({ ...s, own: s.affiliations.find((x) => x.key === a.key) }))
    .filter((s) => everyone || a.suppliers.some((x) => x.id === s.id) || (s.own && hasDifferences(s.own, s.rules)))
    .sort((x, y) => x.name.localeCompare(y.name, 'it'));
  return (
    <section className={`${cardClass} overflow-hidden text-xs`}>
      <CardHeader title={tr('Fornitori')} count={rows.length}
        info={tr('Qui vedi solo le differenze rispetto alle regole generali del fornitore.')}
        actions={a.kind === 'diretto' && <Link to="/fornitori/mandati" state={fromHere(originName(a))} className={buttonClass('secondary', 'sm')}>{tr('Apri i mandati')}</Link>} />
      {everyone && rows.length > 0 && <p className="border-b border-line px-4 py-3 text-slate-700">{tr('Questa agenzia non ha un elenco di fornitori: valgono tutti quelli registrati.')}</p>}
      {rows.length === 0 ? <EmptyState title={tr('Nessun fornitore')} description={a.kind === 'agenzia' ? tr('Si indicano nei dati dell\'agenzia.') : tr('Compaiono qui i fornitori dei mandati diretti in corso.')} /> : (
        <ul className="divide-y divide-line">
          {rows.map((s) => (
            <li key={s.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
              <SupplierLogo slug={s.slug} name={s.name} />
              <div className="min-w-0 flex-1 basis-48 space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 wrap-anywhere">{s.name}</h3>
                {s.own && hasDifferences(s.own, s.rules) ? (
                  <>
                    <p className="font-medium text-amber-800">{tr('Cosa cambia rispetto alle regole del fornitore')}</p>
                    <RuleDifferencesList general={s.rules} affiliation={s.own} className="text-slate-800" />
                  </>
                ) : <p className="text-muted">{s.own || canReadAll ? tr('Nessuna differenza: valgono le regole del fornitore.') : (a.kind === 'agenzia' ? tr('Le differenze le vede chi vende questo fornitore con questa agenzia.') : tr('Le differenze le vede chi vende questo fornitore con un mandato diretto.'))}</p>}
              </div>
              <Link to={`/fornitori?supplier=${encodeURIComponent(s.slug)}&affiliazione=${encodeURIComponent(a.key)}`} state={fromHere(originName(a))} aria-label={tr('Apri le regole di {{name}}', { name: s.name })} className={buttonClass('secondary', 'sm')}>{tr('Apri le regole')}</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
