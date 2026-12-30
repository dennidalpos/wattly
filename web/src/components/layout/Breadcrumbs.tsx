import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { labelForPath, useNavigationTrail, type TrailEntry } from '../../context/NavigationTrailContext';
import { useGuardedLink } from '../ui';
import { tr } from '../../i18n';

/** Barra breadcrumb compatta con pulsante «Torna indietro», protetta dal controllo modifiche non salvate. */
export function Breadcrumbs({
  fallbackBack,
  currentLabel,
  showAlways = false,
  className = ''
}: {
  fallbackBack?: TrailEntry | null;
  currentLabel?: string;
  showAlways?: boolean;
  className?: string;
}) {
  const location = useLocation();
  const guardLink = useGuardedLink();
  const { previous, trail } = useNavigationTrail();
  const currentPath = `${location.pathname}${location.search}${location.hash}`;
  const stateFrom = (location.state as { from?: TrailEntry } | null)?.from;

  const backTarget = (stateFrom?.path && stateFrom.path !== currentPath ? stateFrom : null)
    || (fallbackBack?.path && fallbackBack.path !== currentPath ? fallbackBack : null)
    || (previous?.path && previous.path !== currentPath ? previous : null);

  if (!backTarget && !showAlways) return null;

  const items: TrailEntry[] = [];
  if (backTarget) {
    const idx = trail.findIndex((t) => t.path === backTarget.path);
    if (idx > 0) {
      for (const e of trail.slice(Math.max(0, idx - 1), idx)) {
        if (e.path !== currentPath) items.push(e);
      }
    }
    if (!items.some((i) => i.path === backTarget.path)) {
      items.push({ path: backTarget.path, label: backTarget.label || labelForPath(backTarget.path) });
    }
  }
  const activeLabel = currentLabel || labelForPath(currentPath);

  return (
    <nav aria-label={tr('Percorso di navigazione')} className={`flex flex-wrap items-center gap-2 text-xs text-slate-600 ${className}`}>
      {backTarget && (
        <Link
          to={backTarget.path}
          onClick={(e) => guardLink(e, backTarget.path)}
          className="inline-flex items-center gap-1 rounded-md border border-field bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 focus-ring"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          {tr('Torna a {{label}}', { label: tr(backTarget.label || labelForPath(backTarget.path)) })}
        </Link>
      )}
      {items.length > 0 && (
        <ol className="flex flex-wrap items-center gap-1 text-muted">
          {items.map((item) => (
            <li key={item.path} className="inline-flex items-center gap-1">
              <Link
                to={item.path}
                onClick={(e) => guardLink(e, item.path)}
                className="hover:text-brand hover:underline"
              >
                {tr(item.label)}
              </Link>
              <ChevronRight className="w-3 h-3 shrink-0" aria-hidden="true" />
            </li>
          ))}
          <li aria-current="page" className="font-medium text-slate-800">{tr(activeLabel)}</li>
        </ol>
      )}
    </nav>
  );
}
