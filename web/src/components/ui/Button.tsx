import React from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'danger' | 'dangerOutline' | 'success' | 'warning' | 'ghost' | 'link';
export type ButtonSize = 'xs' | 'sm' | 'md';

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-brand hover:bg-brand-strong text-white border border-brand',
  secondary: 'bg-white hover:bg-slate-50 text-slate-700 border border-field',
  outline: 'bg-white hover:bg-sky-50 text-brand border border-sky-300',
  dangerOutline: 'bg-white hover:bg-rose-50 text-rose-700 border border-rose-200',
  danger: 'bg-rose-700 hover:bg-rose-800 text-white border border-rose-700',
  success: 'bg-emerald-700 hover:bg-emerald-800 text-white border border-emerald-700',
  warning: 'bg-amber-700 hover:bg-amber-800 text-white border border-amber-700',
  ghost: 'bg-transparent hover:bg-slate-100 text-slate-700 border border-transparent',
  /** Azione dentro un testo o accanto a un titolo: senza riquadro. Un colore diverso si indica in `className`. */
  link: 'hover:underline'
};
const SIZE: Record<ButtonSize, string> = {
  xs: 'px-2 py-1 text-xs gap-1',
  sm: 'px-2.5 py-1.5 text-xs gap-1',
  md: 'px-3.5 py-2 text-xs gap-1.5'
};

/** Classi del pulsante, utili anche per link che devono sembrare pulsanti. */
export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', extra = ''): string {
  if (variant === 'link') {
    const color = /(^|\s)text-(?!xs|sm|left)/.test(extra) ? '' : 'text-brand';
    return `inline-flex items-center gap-1 rounded font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${VARIANT.link} ${color} ${extra}`;
  }
  return `inline-flex items-center justify-center rounded-lg font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${VARIANT[variant]} ${SIZE[size]} ${extra}`;
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Mostra la rotellina e blocca il pulsante (evita il doppio clic). */
  loading?: boolean;
  icon?: React.ReactNode;
}

/**
 * Pulsante unico dell'app (lotto v11). Di default `type="button"`: per inviare un modulo indicare `type="submit"`.
 */
export function Button({ variant = 'secondary', size = 'md', loading = false, icon, className = '', disabled, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass(variant, size, className)} {...rest}>
      {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}

/** Pulsante con la sola icona: `label` è obbligatoria, la leggono i lettori di schermo e compare al passaggio del mouse. */
export function IconButton({ label, outlined = false, danger = false, className = '', title, type = 'button', children, ...rest }: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & { label: string; outlined?: boolean; danger?: boolean }) {
  return (
    <button
      type={type}
      aria-label={label}
      title={title ?? label}
      className={`inline-flex items-center justify-center shrink-0 p-1.5 rounded-lg transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${outlined ? 'border border-field bg-white' : ''} ${danger ? 'text-rose-700 hover:bg-rose-50' : 'text-muted hover:text-slate-800 hover:bg-slate-100'} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Link interno con l'aspetto di un pulsante. */
export function ButtonLink({ to, variant = 'secondary', size = 'md', icon, className = '', children }: { to: string; variant?: ButtonVariant; size?: ButtonSize; icon?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <Link to={to} className={buttonClass(variant, size, className)}>
      {icon}
      {children}
    </Link>
  );
}
