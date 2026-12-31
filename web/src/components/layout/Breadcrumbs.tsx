import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { labelForPath, logicalRouteKey, useNavigationTrail, type TrailEntry } from '../../context/NavigationTrailContext';
import { useTopBar } from '../../context/TopBarContext';
import { useGuardedLink } from '../ui';
import { tr } from '../../i18n';

/** Barra breadcrumb compatta con freccia «Torna indietro» senza etichette duplicate, proiettata nella TopBar (salvo `inline`). */
export function Breadcrumbs({
  fallbackBack,
  currentLabel,
  showAlways = false,
  inline = false,
  onlyExplicit = false,
  className = ''
}: {
  fallbackBack?: TrailEntry | null;
  currentLabel?: string;
  showAlways?: boolean;
  inline?: boolean;
  onlyExplicit?: boolean;
  className?: string;
}) {
  const topBar = useTopBar();
  const location = useLocation();
  const guardLink = useGuardedLink();
  const { previous, trail } = useNavigationTrail();
  const currentPath = `${location.pathname}${location.search}${location.hash}`;
  const currentKey = logicalRouteKey(currentPath);
  const stateFrom = (location.state as { from?: TrailEntry } | null)?.from;

  const isOther = (e?: TrailEntry | null): e is TrailEntry => Boolean(e?.path && logicalRouteKey(e.path) !== currentKey);

  const backTarget = onlyExplicit
    ? (isOther(stateFrom) ? stateFrom : null) || (isOther(fallbackBack) ? fallbackBack : null)
    : (isOther(stateFrom) ? stateFrom : null) || (isOther(previous) ? previous : null) || (isOther(fallbackBack) ? fallbackBack : null);

  if (!backTarget && !showAlways) return null;

  const backLabel = backTarget ? (backTarget.label || labelForPath(backTarget.path)) : '';
  const items: TrailEntry[] = [];
  if (backTarget) {
    const backKey = logicalRouteKey(backTarget.path);
    const idx = trail.findIndex((t) => logicalRouteKey(t.path) === backKey);
    if (idx > 0) {
      for (const e of trail.slice(Math.max(0, idx - 1), idx)) {
        const key = logicalRouteKey(e.path);
        if (key !== currentKey && key !== backKey) items.push(e);
      }
    }
    if (!items.some((i) => logicalRouteKey(i.path) === backKey)) {
      items.push({ path: backTarget.path, label: backLabel });
    }
  }
  const activeLabel = currentLabel || labelForPath(currentPath);

  if (topBar?.breadcrumb && !inline) {
    return createPortal(
      <nav aria-label={tr('Percorso di navigazione')} className={`flex items-center gap-1 min-w-0 text-xs leading-tight text-muted ${className}`}>
        {backTarget && (
          <Link
            to={backTarget.path}
            onClick={(e) => guardLink(e, backTarget.path)}
            title={tr('Torna a {{label}}', { label: backLabel })}
            aria-label={tr('Torna a {{label}}', { label: backLabel })}
            className="h-6 min-w-6 px-0.5 sm:px-0 sm:w-6 inline-flex items-center justify-center gap-1 rounded text-slate-600 hover:text-brand hover:bg-slate-100 shrink-0 focus-ring max-w-full"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="sm:hidden text-xs truncate max-w-28">{backLabel}</span>
          </Link>
        )}
        {items.length > 0 && (
          <ol className="max-sm:hidden flex items-center gap-1 min-w-0 overflow-hidden">
            {items.map((item, idx) => {
              const isAncestor = idx < items.length - 1;
              return (
                <li key={item.path} className={`inline-flex items-center gap-1 min-w-0 ${isAncestor ? 'max-sm:hidden' : ''}`}>
                  <Link
                    to={item.path}
                    onClick={(e) => guardLink(e, item.path)}
                    className="hover:text-brand hover:underline truncate max-w-36"
                  >
                    {item.label}
                  </Link>
                  <ChevronRight className="w-3 h-3 shrink-0 opacity-70" aria-hidden="true" />
                </li>
              );
            })}
            <li aria-current="page" className="font-medium text-slate-700 truncate max-w-48">{activeLabel}</li>
          </ol>
        )}
      </nav>,
      topBar.breadcrumb
    );
  }

  return (
    <nav aria-label={tr('Percorso di navigazione')} className={`flex flex-wrap items-center gap-1.5 text-xs text-slate-600 ${className}`}>
      {backTarget && (
        <Link
          to={backTarget.path}
          onClick={(e) => guardLink(e, backTarget.path)}
          title={tr('Torna a {{label}}', { label: backLabel })}
          aria-label={tr('Torna a {{label}}', { label: backLabel })}
          className="size-7 inline-flex items-center justify-center rounded-md border border-field bg-white text-slate-700 hover:bg-slate-50 focus-ring shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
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
                {item.label}
              </Link>
              <ChevronRight className="w-3 h-3 shrink-0" aria-hidden="true" />
            </li>
          ))}
          <li aria-current="page" className="font-medium text-slate-800">{activeLabel}</li>
        </ol>
      )}
    </nav>
  );
}
