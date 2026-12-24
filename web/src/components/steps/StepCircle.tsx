import { Check } from 'lucide-react';

/**
 * Numero di un passo: resta sempre visibile e della stessa misura. Fatto = verde con una piccola spunta sul bordo,
 * `current` (il passo da fare adesso) = colore principale, gli altri = bordo neutro. Lo stato va anche scritto accanto.
 */
export function StepCircle({ n, done = false, current = false }: { n: number; done?: boolean; current?: boolean }) {
  const tone = current ? 'bg-brand text-white border-brand' : done ? 'bg-emerald-50 text-emerald-800 border-emerald-600' : 'text-slate-700 border-field';
  return (
    <span className={`relative shrink-0 w-6 h-6 rounded-full border flex items-center justify-center text-xs font-medium ${tone}`} aria-hidden="true">
      {n}
      {done && (
        <span className="absolute -right-1.5 -bottom-1 w-3.5 h-3.5 rounded-full border border-emerald-600 bg-white text-emerald-700 flex items-center justify-center">
          <Check className="w-2.5 h-2.5" strokeWidth={3} />
        </span>
      )}
    </span>
  );
}
