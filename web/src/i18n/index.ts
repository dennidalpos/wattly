import i18next from 'i18next';
import en from './en.json';

/**
 * Lingue dell'interfaccia. Le chiavi sono i testi italiani: un testo senza traduzione resta in italiano.
 * La lingua si sceglie una volta all'avvio (cambiarla ricarica la pagina), così `tr` si può usare ovunque,
 * anche nelle costanti dei moduli e fuori dai componenti.
 */
export type Lang = 'it' | 'en';
export const LANGS: Array<{ code: Lang; label: string }> = [
  { code: 'it', label: 'Italiano' },
  { code: 'en', label: 'English' }
];

const STORAGE_KEY = 'wattly.lang';
/** Scelta fatta prima dell'accesso: dopo il login diventa la preferenza dell'utente. */
const PENDING_KEY = 'wattly.lang.pending';
/** Chiave della preferenza personale salvata sul server. */
export const LANG_PREF_KEY = 'ui.lang';

export const isLang = (v: unknown): v is Lang => v === 'it' || v === 'en';

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function initialLang(): Lang {
  const saved = read(STORAGE_KEY);
  if (isLang(saved)) return saved;
  const browser = (navigator.languages?.[0] || navigator.language || 'it').slice(0, 2).toLowerCase();
  return isLang(browser) ? browser : 'it';
}

export const lang: Lang = initialLang();
/** Formato di date e numeri della lingua scelta. */
export const locale = lang === 'en' ? 'en-GB' : 'it-IT';

void i18next.init({
  lng: lang,
  fallbackLng: false,
  initAsync: false,
  resources: { en: { translation: en } },
  keySeparator: false,
  nsSeparator: false,
  returnEmptyString: false,
  interpolation: { escapeValue: false }
});
document.documentElement.lang = lang;

/** Testo nella lingua scelta; i segnaposto sono nella forma {{nome}}. */
export function tr(text: string, vars?: Record<string, unknown>): string {
  return i18next.t(text, vars ?? {});
}

/** Salva la lingua in questo browser e ricarica la pagina se è cambiata. */
export function applyLang(next: Lang, { pending = false } = {}): void {
  try {
    localStorage.setItem(STORAGE_KEY, next);
    if (pending) localStorage.setItem(PENDING_KEY, '1');
    else localStorage.removeItem(PENDING_KEY);
  } catch { /* archivio del browser non disponibile: la lingua resta quella attuale */ }
  if (next !== lang) window.location.reload();
}

/** Vero se la lingua è stata scelta nella pagina di accesso e va ancora salvata tra le preferenze. */
export const hasPendingLang = (): boolean => read(PENDING_KEY) === '1';
