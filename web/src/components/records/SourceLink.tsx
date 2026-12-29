import { Link } from 'react-router-dom';
import type { SourceKey } from '@shared/sources';
import { useGuardedLink } from '../ui';
import { tr } from '../../i18n';

/**
 * Collegamento «Fonte» di un avviso: apre la voce in Impostazioni → Informazioni → Riferimenti, chiedendo prima se ci sono modifiche non salvate.
 * `newTab`: dentro un pannello che resta aperto, per non perdere ciò che si sta facendo.
 */
export function SourceLink({ entry, newTab }: { entry: SourceKey; newTab?: boolean }) {
  const guardLink = useGuardedLink();
  const to = `/impostazioni/informazioni/riferimenti#${entry}`;
  return <Link to={to} {...(newTab ? { target: '_blank', rel: 'noreferrer' } : { onClick: (e: React.MouseEvent) => guardLink(e, to) })} className="font-semibold text-brand tap-link hover:underline">{tr('Fonte')}</Link>;
}
