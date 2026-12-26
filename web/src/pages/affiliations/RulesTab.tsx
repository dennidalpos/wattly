import { Link } from 'react-router-dom';
import { can } from '../../api/client';
import { RuleDifferencesList } from '../../components/suppliers/RuleDifferencesList';
import { SupplierLogo } from '../../components/suppliers/SupplierLogo';
import { useAuth } from '../../context/AuthContext';
import { buttonClass, CardHeader, cardClass, EmptyState, LoadError, PageSkeleton } from '../../components/ui';
import { hasDifferences, type SupplierAffiliation } from '../../lib/affiliations';
import { useLoaded, type AffiliationRow } from './data';
import { tr } from '../../i18n';

interface SupplierRules { id: number; slug: string; name: string; rules: Record<string, unknown>; affiliations: SupplierAffiliation[] }

/** Fornitori di un'affiliazione e cosa cambia rispetto alle loro regole generali. */
export function RulesTab({ a }: { a: AffiliationRow }) {
  const { user } = useAuth();
  const { data, error, load } = useLoaded<{ suppliers: SupplierRules[] }>('/api/suppliers', a.key);
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <PageSkeleton />;
  // Un'agenzia senza elenco vale per tutti i fornitori
  const everyone = a.kind === 'agenzia' && a.suppliers.length === 0;
  const canReadAll = can(user, 'mandates.manage') || can(user, 'suppliers.manage');
  const rows = data.suppliers.map((s) => ({ ...s, own: s.affiliations.find((x) => x.key === a.key) }))
    .filter((s) => everyone || a.suppliers.some((x) => x.id === s.id) || (s.own && hasDifferences(s.own, s.rules)))
    .sort((x, y) => x.name.localeCompare(y.name, 'it'));
  return (
    <section className={`${cardClass} overflow-hidden text-xs`}>
      <CardHeader title={tr('Fornitori')} count={rows.length}
        info={tr('Le regole di un fornitore sono generali: ogni affiliazione tiene solo ciò che per lei cambia.')}
        actions={<Link to={a.kind === 'agenzia' ? '/mandati/agenzie' : '/mandati/mandati'} className={buttonClass('secondary', 'sm')}>{a.kind === 'agenzia' ? tr('Apri Agenzie') : tr('Apri i mandati')}</Link>} />
      {everyone && rows.length > 0 && <p className="border-b border-line px-4 py-3 text-slate-700">{tr('Questa agenzia non ha un elenco di fornitori: valgono tutti quelli registrati.')}</p>}
      {rows.length === 0 ? <EmptyState title={tr('Nessun fornitore')} description={a.kind === 'agenzia' ? tr('Si indicano nella scheda dell\'agenzia.') : tr('Compaiono qui i fornitori dei mandati diretti in corso.')} /> : (
        <ul className="divide-y divide-line">
          {rows.map((s) => (
            <li key={s.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
              <SupplierLogo slug={s.slug} name={s.name} />
              <div className="min-w-0 flex-1 basis-48 space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 wrap-anywhere">{s.name}</h3>
                {s.own && hasDifferences(s.own, s.rules) ? (
                  <>
                    <p className="font-medium text-amber-800">{tr('Cosa cambia rispetto alle regole generali')}</p>
                    <RuleDifferencesList general={s.rules} affiliation={s.own} className="text-slate-800" />
                  </>
                ) : <p className="text-muted">{s.own || canReadAll ? tr('Nessuna differenza: valgono le regole generali.') : tr('Le differenze le vede chi vende questo fornitore con questa affiliazione.')}</p>}
              </div>
              <Link to={`/offerte/regole?supplier=${encodeURIComponent(s.slug)}&affiliazione=${encodeURIComponent(a.key)}`} aria-label={tr('Apri le regole di {{name}}', { name: s.name })} className={buttonClass('secondary', 'sm')}>{tr('Apri le regole')}</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
