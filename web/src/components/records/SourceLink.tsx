import { Link } from 'react-router-dom';
import type { SourceKey } from '@shared/sources';
import { useGuardedLink } from '../ui';
import { tr } from '../../i18n';

/** Collegamento «Fonte» di un avviso: apre la voce in Impostazioni → Riferimenti, chiedendo prima se ci sono modifiche non salvate. */
export function SourceLink({ entry }: { entry: SourceKey }) {
  const guardLink = useGuardedLink();
  const to = `/impostazioni/riferimenti#${entry}`;
  return <Link to={to} onClick={(e) => guardLink(e, to)} className="font-semibold text-brand tap-link hover:underline">{tr('Fonte')}</Link>;
}
