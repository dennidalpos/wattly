import { useEffect } from 'react';
import { usePreference, usePreferencesReady } from '../context/PreferencesContext';
import { tr } from '../i18n';

/**
 * Preferenze di aspetto e di lavoro dell'utente (Impostazioni → Preferenze), salvate come le altre per ogni utente.
 * Tema, colore, testo e densità diventano attributi di <html> letti da `index.css` e `theme-prefs.css`.
 */
export type Theme = 'light' | 'dark' | 'contrast' | 'system';
export type Accent = 'sky' | 'teal' | 'emerald' | 'indigo' | 'violet' | 'rose' | 'orange';
export type Density = 'compact' | 'normal' | 'comfortable';
export type TextSize = 'sm' | 'md' | 'lg' | 'xl';
export type PageWidth = 'normal' | 'wide' | 'full';

export const UI_KEYS = {
  theme: 'ui.theme',
  accent: 'ui.accent',
  density: 'ui.density',
  text: 'ui.text',
  width: 'ui.width',
  scrollBoxes: 'ui.scrollBoxes',
  startPage: 'ui.startPage',
  pageSize: 'ui.pageSize',
  openMenus: 'ui.openMenus',
  navMini: 'ui.navMini'
} as const;

/** Le scelte del menu Aspetto: «Ripristina aspetto» toglie queste. */
export const LOOK_KEYS: readonly string[] = [UI_KEYS.theme, UI_KEYS.accent, UI_KEYS.density, UI_KEYS.text, UI_KEYS.width];

export const THEMES: Array<{ value: Theme; label: string }> = [
  { value: 'light', label: tr('Chiaro') },
  { value: 'dark', label: tr('Scuro') },
  { value: 'contrast', label: tr('Alto contrasto') },
  { value: 'system', label: tr('Come il sistema') }
];

/** Colore principale e il campione mostrato nella scelta (colori Tailwind 600). */
export const ACCENTS: Array<{ value: Accent; label: string; swatch: string }> = [
  { value: 'sky', label: tr('Azzurro'), swatch: 'oklch(58.8% 0.158 241.966)' },
  { value: 'teal', label: tr('Verde acqua'), swatch: 'oklch(60% 0.118 184.704)' },
  { value: 'emerald', label: tr('Verde'), swatch: 'oklch(59.6% 0.145 163.225)' },
  { value: 'indigo', label: tr('Indaco'), swatch: 'oklch(51.1% 0.262 276.966)' },
  { value: 'violet', label: tr('Viola'), swatch: 'oklch(54.1% 0.281 293.009)' },
  { value: 'rose', label: tr('Rosa'), swatch: 'oklch(58.6% 0.253 17.585)' },
  { value: 'orange', label: tr('Arancio'), swatch: 'oklch(64.6% 0.222 41.116)' }
];

export const DENSITIES: Array<{ value: Density; label: string }> = [
  { value: 'compact', label: tr('Compatta') },
  { value: 'normal', label: tr('Normale') },
  { value: 'comfortable', label: tr('Ariosa') }
];

export const TEXT_SIZES: Array<{ value: TextSize; label: string }> = [
  { value: 'sm', label: tr('Piccolo') },
  { value: 'md', label: tr('Normale') },
  { value: 'lg', label: tr('Grande') },
  { value: 'xl', label: tr('Molto grande') }
];

export const WIDTHS: Array<{ value: PageWidth; label: string }> = [
  { value: 'normal', label: tr('Normale (1440 px)') },
  { value: 'wide', label: tr('Larga (1920 px)') },
  { value: 'full', label: tr('Tutto lo schermo') }
];

export const PAGE_SIZES = [25, 50, 100, 200] as const;

/** Classe della larghezza massima del contenuto. */
export const WIDTH_CLASS: Record<PageWidth, string> = { normal: 'max-w-[1440px]', wide: 'max-w-[1920px]', full: 'max-w-none' };

const pick = <T extends string>(v: unknown, allowed: readonly { value: T }[], fallback: T): T =>
  allowed.some((a) => a.value === v) ? (v as T) : fallback;

export function useUiPrefs() {
  const [theme, setTheme] = usePreference<Theme>(UI_KEYS.theme, 'light');
  const [accent, setAccent] = usePreference<Accent>(UI_KEYS.accent, 'sky');
  const [density, setDensity] = usePreference<Density>(UI_KEYS.density, 'normal');
  const [text, setText] = usePreference<TextSize>(UI_KEYS.text, 'md');
  const [width, setWidth] = usePreference<PageWidth>(UI_KEYS.width, 'normal');
  const [scrollBoxes, setScrollBoxes] = usePreference<boolean>(UI_KEYS.scrollBoxes, true);
  const [startPage, setStartPage] = usePreference<string>(UI_KEYS.startPage, '/');
  const [pageSize, setPageSize] = usePreference<number>(UI_KEYS.pageSize, 50);
  const [navMini, setNavMini] = usePreference<boolean>(UI_KEYS.navMini, false);
  return {
    theme: pick(theme, THEMES, 'light'), setTheme,
    accent: pick(accent, ACCENTS, 'sky'), setAccent,
    density: pick(density, DENSITIES, 'normal'), setDensity,
    text: pick(text, TEXT_SIZES, 'md'), setText,
    width: pick(width, WIDTHS, 'normal'), setWidth,
    scrollBoxes: scrollBoxes !== false, setScrollBoxes,
    startPage: typeof startPage === 'string' && startPage.startsWith('/') ? startPage : '/', setStartPage,
    pageSize: (PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : 50, setPageSize,
    navMini: navMini === true, setNavMini
  };
}

/** Sezioni del menu laterale aperte dall'utente (indirizzo della sezione); in partenza sono tutte chiuse. */
export function useOpenMenus(): { isOpen: (section: string) => boolean; toggle: (section: string) => void } {
  const [saved, setSaved] = usePreference<string[]>(UI_KEYS.openMenus, []);
  const opened = Array.isArray(saved) ? saved : [];
  return {
    isOpen: (section) => opened.includes(section),
    toggle: (section) => setSaved(opened.includes(section) ? opened.filter((s) => s !== section) : [...opened, section])
  };
}

/** true se il sistema operativo chiede il tema scuro. */
function useSystemDark(enabled: boolean): boolean {
  const query = '(prefers-color-scheme: dark)';
  const get = () => typeof window !== 'undefined' && window.matchMedia(query).matches;
  useEffect(() => {
    if (!enabled) return;
    const mq = window.matchMedia(query);
    const on = () => document.documentElement.setAttribute('data-theme', mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [enabled]);
  return enabled && get();
}

const LOOK_ATTRS = ['data-theme', 'data-accent', 'data-density', 'data-text'] as const;
/** Ultimo aspetto usato in questo browser: lo legge `public/theme-boot.js` prima che parta l'interfaccia. */
const BOOT_KEY = 'ui.boot';

/**
 * Aspetto di base, fuori dal gestionale: resta solo l'ultimo colore principale usato in questo browser.
 * La pagina di accesso è sempre scura, come il suo sfondo. Si ricorda per il prossimo caricamento.
 */
export function clearLook(login: boolean): void {
  const root = document.documentElement;
  const accent = root.getAttribute('data-accent');
  for (const k of LOOK_ATTRS) if (k !== 'data-accent') root.removeAttribute(k);
  if (login) root.setAttribute('data-theme', 'dark');
  const look = { ...(login ? { 'data-theme': 'dark' } : {}), ...(accent ? { 'data-accent': accent } : {}) };
  try { localStorage.setItem(BOOT_KEY, JSON.stringify(look)); } catch { /* memoria del browser non disponibile */ }
}

/**
 * Applica tema, colore, testo e densità a <html> mentre l'utente è dentro il gestionale.
 * Finché le preferenze non ci sono resta l'aspetto messo da `theme-boot.js`; all'uscita ci pensa `clearLook`.
 */
export function useApplyUiPrefs(): void {
  const p = useUiPrefs();
  const ready = usePreferencesReady();
  const systemDark = useSystemDark(p.theme === 'system');
  const effective = p.theme === 'system' ? (systemDark ? 'dark' : 'light') : p.theme;
  useEffect(() => {
    if (!ready) return;
    const attrs: Record<(typeof LOOK_ATTRS)[number], string> = { 'data-theme': effective, 'data-accent': p.accent, 'data-density': p.density, 'data-text': p.text };
    for (const [k, v] of Object.entries(attrs)) document.documentElement.setAttribute(k, v);
    try { localStorage.setItem(BOOT_KEY, JSON.stringify({ ...attrs, system: p.theme === 'system' })); } catch { /* memoria del browser non disponibile */ }
  }, [ready, effective, p.theme, p.accent, p.density, p.text]);
}
