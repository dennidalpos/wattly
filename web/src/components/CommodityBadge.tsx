import React from 'react';
import { Flame, Zap } from 'lucide-react';
import { tr } from '../i18n';

const TONE: Record<string, string> = {
  LUCE: 'bg-amber-100 text-amber-800',
  GAS: 'bg-cyan-100 text-cyan-800',
  DUAL: 'bg-slate-100 text-slate-700'
};

/** Luce, gas o dual: stesso colore e stessa icona in tutta l'app. */
export function CommodityBadge({ commodity }: { commodity?: string | null }) {
  const c = (commodity || '').toUpperCase();
  if (!c) return null;
  return (
    <span className={`inline-flex shrink-0 items-center gap-0.5 px-1.5 py-px rounded text-xs font-bold ${TONE[c] || TONE.DUAL}`}>
      {(c === 'LUCE' || c === 'DUAL') && <Zap className="w-3 h-3" aria-hidden="true" />}
      {(c === 'GAS' || c === 'DUAL') && <Flame className="w-3 h-3" aria-hidden="true" />}
      {tr(c)}
    </span>
  );
}
