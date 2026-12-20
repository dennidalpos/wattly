import React, { useId } from 'react';

/** Classi comuni dei campi: stesso bordo, altezza e focus ovunque (lotto v11). */
export const inputClass = 'w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/40 focus:border-sky-600 disabled:bg-slate-100';

/**
 * Etichetta + campo + suggerimento/errore. Il campo figlio riceve `id` e `aria-describedby`
 * se non li ha già, così l'etichetta è collegata anche per i lettori di schermo.
 */
export function Field({ label, hint, error, className = '', children }: { label: React.ReactNode; hint?: React.ReactNode; error?: React.ReactNode; className?: string; children: React.ReactElement<Record<string, unknown>> }) {
  const autoId = useId();
  const id = (children.props.id as string | undefined) || autoId;
  const descId = hint || error ? `${id}-desc` : undefined;
  const child = React.cloneElement(children, {
    id,
    'aria-describedby': descId,
    'aria-invalid': error ? true : undefined
  });
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-xs font-bold text-slate-600 mb-1">{label}</label>
      {child}
      {(hint || error) && (
        <p id={descId} className={`mt-1 text-xs ${error ? 'text-rose-700 font-semibold' : 'text-slate-500'}`}>{error || hint}</p>
      )}
    </div>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputClass} ${props.className || ''}`} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputClass} ${props.className || ''}`} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${inputClass} ${props.className || ''}`} />;
}
