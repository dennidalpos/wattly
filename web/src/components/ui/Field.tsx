import React, { useId } from 'react';
import { InfoTip } from './InfoTip';

/** Classi comuni dei campi: stesso bordo, altezza e focus ovunque (lotto v11). */
export const inputClass = 'w-full border border-field rounded-md px-2.5 py-2 text-xs bg-white placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-sky-600/40 focus:border-sky-600 disabled:bg-slate-100';

/**
 * Etichetta + campo + suggerimento/errore. Il campo figlio riceve `id` e `aria-describedby`
 * se non li ha già, così l'etichetta è collegata anche per i lettori di schermo.
 * `hint` resta visibile (vincoli da leggere mentre si compila); `info` sta nell'icona ⓘ accanto all'etichetta.
 * Se il figlio è un riquadro con più campi, l'etichetta dà il nome al gruppo.
 */
export function Field({ label, hint, info, error, className = '', children }: { label: React.ReactNode; hint?: React.ReactNode; info?: React.ReactNode; error?: React.ReactNode; className?: string; children: React.ReactElement<Record<string, unknown>> }) {
  const autoId = useId();
  const id = (children.props.id as string | undefined) || autoId;
  const descId = hint || error ? `${id}-desc` : undefined;
  const group = typeof children.type === 'string' && !['input', 'select', 'textarea'].includes(children.type);
  const labelClass = `block text-xs font-medium text-slate-700 ${info ? '' : 'mb-1'}`;
  const child = React.cloneElement(children, {
    ...(group ? { role: 'group', 'aria-labelledby': `${id}-label` } : { id }),
    ...(descId ? { 'aria-describedby': descId } : {}),
    ...(error ? { 'aria-invalid': true } : {})
  });
  const labelEl = group ? <div id={`${id}-label`} className={labelClass}>{label}</div> : <label htmlFor={id} className={labelClass}>{label}</label>;
  return (
    <div className={className}>
      {info ? <div className="flex items-center gap-1">{labelEl}<InfoTip about={typeof label === 'string' ? label : ''}>{info}</InfoTip></div> : labelEl}
      {child}
      {(hint || error) && (
        <p id={descId} role={error ? 'alert' : undefined} className={`mt-1 text-xs ${error ? 'text-rose-700 font-medium' : 'text-muted'}`}>{error || hint}</p>
      )}
    </div>
  );
}

/** Larghezza, bordo e sfondo di base lasciano il posto a quelli indicati dalla pagina (es. `w-40`, `border-rose-500 bg-rose-50`). */
function fieldClass(extra = ''): string {
  let base = inputClass;
  if (/(^|\s)(w-|flex-1)/.test(extra)) base = base.replace('w-full ', '');
  if (/(^|\s)border-/.test(extra)) base = base.replace('border-field ', '');
  if (/(^|\s)py-/.test(extra)) base = base.replace('py-2 ', '');
  if (/(^|\s)bg-/.test(extra)) base = base.replace('bg-white ', '');
  return `${base} ${extra}`;
}

/** Campo con un errore da correggere. */
export const fieldErrorClass = 'border-rose-500 bg-rose-50';

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={fieldClass(props.className)} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${fieldClass(props.className)} select-arrow pr-7`} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={fieldClass(props.className)} />;
}

/** Casella con il suo testo a destra: tutta la riga è cliccabile. `items-start` per i testi su più righe. */
export function Checkbox({ children, className = '', ...input }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & { children: React.ReactNode }) {
  const top = /\bitems-start\b/.test(className);
  const base = [/\binline-flex\b/.test(className) ? '' : 'flex', top ? '' : 'items-center', /\bgap-/.test(className) ? '' : 'gap-2', input.disabled ? '' : 'cursor-pointer'].filter(Boolean).join(' ');
  return (
    <label className={`${base} ${className}`}>
      <input {...input} type="checkbox" className={top ? 'mt-0.5' : undefined} />
      {children}
    </label>
  );
}
