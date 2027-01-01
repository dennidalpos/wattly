import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import type { SourceKey } from '@shared/sources';
import { api, DATA_CHANGED_EVENT } from '../../api/client';
import { useFromHere } from '../../context/NavigationTrailContext';
import { usePreference } from '../../context/PreferencesContext';
import { SourceLink } from './SourceLink';
import { Notice } from '../ui';
import { tr } from '../../i18n';

export const DISMISSED_WARNINGS_KEY = 'ui.dismissedAgentWarnings';

export interface AgentWarning {
  code: string;
  severity: 'warning' | 'info';
  message: string;
  field?: string;
  link?: string;
  sourceKey?: SourceKey;
}

export interface AgentStatus {
  complete: boolean;
  missing: Array<{ field: string; label: string }>;
  blocking: Array<{ field: string; label: string }>;
  graceUntil: string | null;
  inGrace: boolean;
  unlocked: boolean;
  isEmployee: boolean;
  blockedForNewWork: boolean;
  warnings: AgentWarning[];
}

export function useAgentStatus(refreshKey = 0): AgentStatus | null {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const load = useCallback(() => {
    api<AgentStatus>('/api/users/me/status').then(setStatus).catch(() => setStatus(null));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(DATA_CHANGED_EVENT, load);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, load);
  }, [load, refreshKey]);
  return status;
}

/** Avvisi fiscali/operativi del profilo agente e blocco per profilo incompleto (#229). Gli avvisi non bloccanti sono dimissibili. */
export function AgentWarningsBanner({
  status: passed,
  refreshKey = 0,
  className = '',
  showGraceAndBlock = true
}: {
  status?: AgentStatus | null;
  refreshKey?: number;
  className?: string;
  showGraceAndBlock?: boolean;
}) {
  const fromHere = useFromHere();
  const [dismissed, setDismissed] = usePreference<string[]>(DISMISSED_WARNINGS_KEY, []);
  const fetched = useAgentStatus(passed === undefined ? refreshKey : 0);
  const status = passed === undefined ? fetched : passed;
  if (!status) return null;

  const dismissedSet = new Set(Array.isArray(dismissed) ? dismissed : []);
  const warnings = (showGraceAndBlock ? status.warnings : status.warnings.filter((w) => w.code !== 'PROFILE_GRACE'))
    .filter((w) => !dismissedSet.has(w.code));
  const showBlock = showGraceAndBlock && status.blockedForNewWork;
  if (!showBlock && warnings.length === 0) return null;

  const dismiss = (code: string) => {
    const next = [...new Set([...(Array.isArray(dismissed) ? dismissed : []), code])];
    setDismissed(next);
  };

  const firstField = status.blocking[0]?.field;
  const missingText = (fields: AgentStatus['missing']) => tr('Campi mancanti ({{n}}): {{list}}.', { n: fields.length, list: fields.map((m) => tr(m.label)).join(', ') });
  const profileLink = firstField ? `/impostazioni/profilo?campo=${firstField}#account` : '/impostazioni/profilo#account';

  return (
    <div className={`space-y-2 ${className}`}>
      {showBlock && (
        <Notice tone="error" role="alert" title={tr('Profilo incompleto: creazione di nuove pratiche e PDA bloccata')}>
          <div className="mt-1 space-y-1">
            {status.blocking.length > 0 && <p>{missingText(status.blocking)}</p>}
            <Link to={profileLink} state={fromHere()} className="inline-block font-semibold underline tap-link">
              {tr('Completa il profilo')}
            </Link>
          </div>
        </Notice>
      )}
      {warnings.map((w) => (
        <Notice key={w.code} tone={w.severity === 'warning' ? 'warning' : 'info'} role="status">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span>{w.message}{w.code === 'PROFILE_INCOMPLETE' && ` ${missingText(status.missing.filter((m) => !status.blocking.some((b) => b.field === m.field)))}`}</span>
              {(w.link || w.sourceKey) && (
                <span className="ml-2 inline-flex flex-wrap items-center gap-2">
                  {w.link && (
                    <Link to={w.link} state={fromHere()} className="font-semibold text-brand tap-link hover:underline">
                      {w.code.startsWith('PROFILE_') ? tr('Completa il profilo') : tr('Apri profilo')}
                    </Link>
                  )}
                  {w.sourceKey && <SourceLink entry={w.sourceKey} />}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(w.code)}
              aria-label={tr('Nascondi avviso')}
              title={tr('Nascondi questo avviso (puoi ripristinarlo nelle Impostazioni)')}
              className="shrink-0 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-black/5 hover:text-slate-900 cursor-pointer focus-ring"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{tr('Nascondi')}</span>
            </button>
          </div>
        </Notice>
      ))}
    </div>
  );
}
