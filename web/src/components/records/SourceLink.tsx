import { Link } from 'react-router-dom';
import { SOURCES, type SourceKey } from '@shared/sources';
import { useFromHere } from '../../context/NavigationTrailContext';
import { useGuardedLink } from '../ui';
import { tr } from '../../i18n';

/**
 * Collegamento a una norma: apre la voce in Impostazioni → Informazioni → Riferimenti con un'etichetta parlante
 * e salva la pagina di origine per tornare indietro con i breadcrumb.
 */
export function SourceLink({ entry, label, newTab, className = '' }: { entry: SourceKey; label?: string; newTab?: boolean; className?: string }) {
  const guardLink = useGuardedLink();
  const fromHere = useFromHere();
  const source = SOURCES[entry];
  const to = `/impostazioni/informazioni#riferimenti/${entry}`;
  const text = label ?? tr(source.shortLabel);
  return (
    <Link
      to={to}
      state={newTab ? undefined : fromHere()}
      title={tr(source.rule)}
      {...(newTab ? { target: '_blank', rel: 'noreferrer' } : { onClick: (e: React.MouseEvent) => guardLink(e, to) })}
      className={`font-semibold text-brand tap-link hover:underline ${className}`}
    >
      {text}
    </Link>
  );
}
