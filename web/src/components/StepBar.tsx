import React from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { buttonClass, cardClass } from './ui';
import { tr } from '../i18n';

/** done = fatto · todo = manca · optional = si può saltare · neutral = informazione non registrata dal gestionale */
export type StepState = 'done' | 'todo' | 'optional' | 'neutral';
export interface Step {
  key: string;
  to: string;
  label: string;
  /** Situazione in poche parole, es. "2 agenzie" o "Da inserire" */
  status: string;
  state: StepState;
}

const CIRCLE: Record<StepState, string> = {
  done: 'text-emerald-700 border-transparent',
  todo: 'text-amber-900 border-amber-600',
  optional: 'text-muted border-line',
  neutral: 'text-muted border-line'
};
const STATE_TEXT: Record<StepState, string> = { done: tr('fatto'), todo: tr('da fare'), optional: tr('facoltativo'), neutral: '' };

/** Passo da fare adesso: `key` è quello evidenziato nella barra. Senza `cta` il passo si fa nella pagina aperta. */
export interface NextStep {
  key?: string;
  text: string;
  detail?: string;
  to: string;
  cta?: string;
  extra?: { to: string; label: string };
}

/**
 * Percorso a passi numerati: ogni passo dice a che punto è e porta alla sua pagina.
 * `current` è la pagina aperta; `next` il passo da fare adesso, sotto la barra; `intro` la situazione o la spiegazione della pagina.
 */
export function StepBar({ label, steps, current, next, intro }: {
  label: string;
  steps: Step[];
  current?: string;
  next?: NextStep | null;
  intro?: React.ReactNode;
}) {
  const nextIndex = next?.key ? steps.findIndex((s) => s.key === next.key) : -1;
  return (
    <div className={`${cardClass} overflow-hidden`}>
      <nav aria-label={label}>
        <ol className="grid grid-cols-2 md:flex md:divide-x divide-line">
          {steps.map((s, i) => {
            const active = s.key === current;
            const isNext = i === nextIndex;
            return (
              <li key={s.key} className="min-w-0 md:flex-1">
                <Link
                  to={s.to}
                  aria-current={active ? 'page' : undefined}
                  className={`h-full flex items-center gap-2 px-3 py-2.5 border-b-2 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600 ${active ? 'border-brand' : 'border-transparent hover:bg-slate-50'}`}
                >
                  <span className={`shrink-0 w-6 h-6 rounded-full border flex items-center justify-center text-xs font-medium ${isNext ? 'bg-brand text-white border-brand' : CIRCLE[s.state]}`} aria-hidden="true">
                    {s.state === 'done' && !isNext ? <Check className="w-4 h-4" /> : i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className={`block text-xs font-medium ${active ? 'text-brand-strong' : 'text-slate-900'}`}>{s.label}</span>
                    <span className={`block text-xs truncate ${s.state === 'todo' ? 'text-amber-800' : 'text-muted'}`}>{s.status}</span>
                    {STATE_TEXT[s.state] && <span className="sr-only">({STATE_TEXT[s.state]})</span>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>
      {(intro || next) && (
        <div className="px-4 py-3 border-t border-line space-y-2 text-xs">
          {intro && <p className="text-slate-700">{intro}</p>}
          {next && (
            <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1 basis-52">
                <div className="text-sm font-semibold text-slate-900">
                  {nextIndex >= 0 && <span className="sr-only">{tr('Prossimo passo: {{n}} di {{total}}', { n: nextIndex + 1, total: steps.length })}. </span>}
                  {next.text}
                </div>
                {next.detail && <div className="text-muted">{next.detail}</div>}
              </div>
              {next.extra && <Link to={next.extra.to} className={buttonClass('secondary')}>{next.extra.label}</Link>}
              {next.cta && <Link to={next.to} className={buttonClass('primary')}>{next.cta}</Link>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
