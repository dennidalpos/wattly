import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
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
  done: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  todo: 'bg-amber-100 text-amber-900 border-amber-200',
  optional: 'bg-slate-100 text-slate-600 border-field',
  neutral: 'bg-slate-100 text-slate-600 border-field'
};
const STATE_TEXT: Record<StepState, string> = { done: tr('fatto'), todo: tr('da fare'), optional: tr('facoltativo'), neutral: '' };

/**
 * Percorso a passi numerati: ogni passo dice a che punto è e porta alla sua pagina.
 * `current` è la pagina aperta; `next` il passo da fare adesso, con il suo pulsante; `intro` spiega la pagina aperta.
 */
export function StepBar({ label, steps, current, next, intro }: {
  label: string;
  steps: Step[];
  current?: string;
  /** Senza `cta` è solo un'indicazione: il passo si fa nella pagina aperta */
  next?: { text: string; to: string; cta?: string } | null;
  intro?: React.ReactNode;
}) {
  return (
    <div className={`${cardClass} overflow-hidden`}>
      <nav aria-label={label}>
        <ol className="grid grid-cols-2 md:flex md:divide-x divide-line">
          {steps.map((s, i) => {
            const active = s.key === current;
            return (
              <li key={s.key} className="min-w-0 md:flex-1">
                <Link
                  to={s.to}
                  aria-current={active ? 'page' : undefined}
                  className={`h-full flex items-center gap-2.5 px-3 py-2.5 border-b-[3px] transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600 ${active ? 'border-brand bg-sky-50' : 'border-transparent hover:bg-slate-50'}`}
                >
                  <span className={`shrink-0 w-7 h-7 rounded-full border flex items-center justify-center text-xs font-extrabold ${CIRCLE[s.state]}`} aria-hidden="true">
                    {s.state === 'done' ? <Check className="w-4 h-4" /> : i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className={`block text-xs font-extrabold ${active ? 'text-brand-strong' : 'text-slate-900'}`}>{s.label}</span>
                    <span className={`block text-xs truncate ${s.state === 'todo' ? 'text-amber-800 font-semibold' : 'text-muted'}`}>{s.status}</span>
                    {STATE_TEXT[s.state] && <span className="sr-only">({STATE_TEXT[s.state]})</span>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>
      {(intro || next) && (
        <div className="px-4 py-3 border-t border-line flex flex-wrap items-center justify-between gap-3 text-xs">
          {intro && <p className="text-slate-700 basis-72 flex-1">{intro}</p>}
          {next && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-900">{next.text}</span>
              {next.cta && <Link to={next.to} className={buttonClass('primary', 'sm')}>{next.cta} <ArrowRight className="w-3.5 h-3.5" /></Link>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
