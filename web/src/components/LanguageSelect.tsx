import React from 'react';
import { Languages } from 'lucide-react';
import { applyLang, isLang, lang, LANGS, tr } from '../i18n';

/** Scelta della lingua: cambiarla ricarica la pagina. `onPick` salva la preferenza prima del ricaricamento. */
export function LanguageSelect({ onPick, className = '' }: { onPick: (next: 'it' | 'en') => void | Promise<void>; className?: string }) {
  return (
    <label className={`inline-flex items-center gap-1.5 text-xs ${className}`}>
      <Languages className="w-3.5 h-3.5" aria-hidden="true" />
      <span className="sr-only">{tr('Lingua')}</span>
      <select
        value={lang}
        onChange={(e) => { if (isLang(e.target.value)) void onPick(e.target.value); }}
        className="bg-transparent border border-current/30 rounded px-1.5 py-1 font-semibold cursor-pointer"
      >
        {LANGS.map((l) => <option key={l.code} value={l.code} className="text-slate-900">{l.label}</option>)}
      </select>
    </label>
  );
}

/** Lingua scelta prima dell'accesso: vale subito e diventa la preferenza dell'utente che entra. */
export const pickLangBeforeLogin = (next: 'it' | 'en') => applyLang(next, { pending: true });
