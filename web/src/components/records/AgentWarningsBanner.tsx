import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SourceKey } from '@shared/sources';
import { api, DATA_CHANGED_EVENT } from '../../api/client';
import { SourceLink } from './SourceLink';
import { Notice } from '../ui';
import { tr } from '../../i18n';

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

/** Avvisi fiscali/operativi del profilo agente e blocco per profilo incompleto (#229). */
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
  const fetched = useAgentStatus(passed === undefined ? refreshKey : 0);
  const status = passed === undefined ? fetched : passed;
  if (!status) return null;

  const warnings = showGraceAndBlock ? status.warnings : status.warnings.filter((w) => w.code !== 'PROFILE_GRACE');
  const showBlock = showGraceAndBlock && status.blockedForNewWork;
  if (!showBlock && warnings.length === 0) return null;

  const firstField = status.missing[0]?.field;
  const profileLink = firstField ? `/impostazioni/profilo?campo=${firstField}#account` : '/impostazioni/profilo#account';

  return (
    <div className={`space-y-2 ${className}`}>
      {showBlock && (
        <Notice tone="error" role="alert" title={tr('Profilo incompleto: creazione di nuove pratiche e PDA bloccata')}>
          <div className="mt-1 space-y-1">
            {status.missing.length > 0 && (
              <p>
                {tr('Campi mancanti ({{n}}): {{list}}.', {
                  n: status.missing.length,
                  list: status.missing.map((m) => tr(m.label)).join(', ')
                })}
              </p>
            )}
            <Link to={profileLink} className="inline-block font-semibold underline tap-link">
              {tr('Completa il profilo')}
            </Link>
          </div>
        </Notice>
      )}
      {warnings.map((w) => (
        <Notice key={w.code} tone={w.severity === 'warning' ? 'warning' : 'info'} role="status">
          <span>{w.message}</span>
          {(w.link || w.sourceKey) && (
            <span className="ml-2 inline-flex flex-wrap items-center gap-2">
              {w.link && (
                <Link to={w.link} className="font-semibold text-brand tap-link hover:underline">
                  {w.code === 'PROFILE_GRACE' ? tr('Completa il profilo') : tr('Apri profilo')}
                </Link>
              )}
              {w.sourceKey && <SourceLink entry={w.sourceKey} />}
            </span>
          )}
        </Notice>
      ))}
    </div>
  );
}
