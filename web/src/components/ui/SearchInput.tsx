import React from 'react';
import { Search } from 'lucide-react';
import { inputClass } from './Field';

/** Campo di ricerca con lente. `label` è il nome letto dai lettori di schermo; `className` dà la larghezza al riquadro. */
export function SearchInput({ label, className = '', ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string }) {
  return (
    <div className={`relative ${className}`}>
      <Search className="w-4 h-4 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
      <input type="search" aria-label={label} {...rest} className={`${inputClass} pl-8.5`} />
    </div>
  );
}
