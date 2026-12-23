import React from 'react';
import { expiryTone, fmtDate, fmtRelativeDays } from '../../lib/format';
import { tr } from '../../i18n';

/**
 * Data in formato gg/mm/aaaa (lotto v11, U3). Con `relative` aggiunge sotto "tra N giorni" / "scaduta da N giorni"
 * e colora le scadenze (rosso passate, ambra entro `warnDays`).
 */
export function DateText({ value, relative = false, warnDays = 60, empty = '—', pastLabel = tr('scaduta'), className = '' }: {
  value: string | null | undefined;
  relative?: boolean;
  warnDays?: number;
  empty?: React.ReactNode;
  pastLabel?: string;
  className?: string;
}) {
  if (!value) return <span className="text-muted">{empty}</span>;
  const rel = relative ? fmtRelativeDays(value, pastLabel) : null;
  const tone = expiryTone(value, warnDays);
  const urgent = tone !== 'text-muted';
  return (
    <span className={`inline-flex flex-col leading-tight ${className}`} title={value}>
      <span className={relative && urgent ? tone : ''}>{fmtDate(value)}</span>
      {rel && <span className={`text-xs ${tone} ${urgent ? 'font-medium' : ''}`}>{rel}</span>}
    </span>
  );
}
