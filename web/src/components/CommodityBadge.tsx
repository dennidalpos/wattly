import React from 'react';
import { Flame, Zap } from 'lucide-react';
import { tr } from '../i18n';

/** Luce, gas o dual: stessa icona in tutta l'app; il colore sta solo nell'icona. */
export function CommodityBadge({ commodity }: { commodity?: string | null }) {
  const c = (commodity || '').toUpperCase();
  if (!c) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-slate-700">
      {(c === 'LUCE' || c === 'DUAL') && <Zap className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />}
      {(c === 'GAS' || c === 'DUAL') && <Flame className="w-3.5 h-3.5 text-cyan-700" aria-hidden="true" />}
      {tr(c)}
    </span>
  );
}
