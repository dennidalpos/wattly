import { useEffect, useState } from 'react';
import { usePreference, usePreferencesReady } from '../context/PreferencesContext';
import { tr } from '../i18n';
import { LOGIN_SCENES, rememberScene, type SceneChoice } from './login-scene';

/**
 * Preferenze di aspetto e di lavoro dell'utente (Impostazioni → Profilo → Preferenze), salvate come le altre per ogni utente.
 * Tema, colore, testo e densità diventano attributi di <html> letti da `index.css` e `theme-prefs.css`.
 */
type Theme = 'light' | 'warm' | 'dark' | 'graphite' | 'oled' | 'contrast' | 'system';
type Accent = 'sky' | 'blue' | 'cyan' | 'teal' | 'emerald' | 'green' | 'indigo' | 'violet' | 'purple' | 'fuchsia' | 'rose' | 'red' | 'orange' | 'amber' | 'slate';
type Corners = 'sharp' | 'normal' | 'round';
type SidebarStyle = 'neutral' | 'tint' | 'dark';
type FontChoice = 'system' | 'readable' | 'serif' | 'mono';
type Toggle = 'on' | 'off';
type Density = 'compact' | 'normal' | 'comfortable';
type TextSize = 'sm' | 'md' | 'lg' | 'xl';
type PageWidth = 'normal' | 'wide' | 'full';

const UI_KEYS = {
  theme: 'ui.theme',
  accent: 'ui.accent',
  density: 'ui.density',
  text: 'ui.text',
  width: 'ui.width',
  corners: 'ui.corners',
  sidebar: 'ui.sidebar',
  font: 'ui.font',
  zebra: 'ui.zebra',
  rowNumbers: 'ui.rowNumbers',
  reduceMotion: 'ui.reduceMotion',
  loginScene: 'ui.loginScene',
  scrollBoxes: 'ui.scrollBoxes',
  startPage: 'ui.startPage',
  pageSize: 'ui.pageSize',
  navMini: 'ui.navMini',
  navExpanded: 'ui.navExpanded',
  navChanged: 'ui.navChanged',
  idleDimMinutes: 'ui.idleDimMinutes',
  idleLock: 'ui.idleLock'
} as const;

/** Le scelte del menu Aspetto: «Ripristina aspetto» toglie queste. */
export const LOOK_KEYS: readonly string[] = [
  UI_KEYS.theme, UI_KEYS.accent, UI_KEYS.density, UI_KEYS.text, UI_KEYS.width,
  UI_KEYS.corners, UI_KEYS.sidebar, UI_KEYS.font, UI_KEYS.zebra, UI_KEYS.rowNumbers, UI_KEYS.reduceMotion, UI_KEYS.loginScene
];

export const THEMES: Array<{ value: Theme; label: string }> = [
  { value: 'light', label: tr('Chiaro') },
  { value: 'warm', label: tr('Carta') },
  { value: 'dark', label: tr('Scuro') },
  { value: 'graphite', label: tr('Grafite') },
  { value: 'oled', label: tr('OLED') },
  { value: 'contrast', label: tr('Alto contrasto') },
  { value: 'system', label: tr('Come il sistema') }
];

/** Colore principale e il campione mostrato nella scelta (colori Tailwind 600). */
export const ACCENTS: Array<{ value: Accent; label: string; swatch: string }> = [
  { value: 'sky', label: tr('Azzurro'), swatch: 'oklch(58.8% 0.158 241.966)' },
  { value: 'blue', label: tr('Blu'), swatch: 'var(--wl-blue-600)' },
  { value: 'cyan', label: tr('Ciano'), swatch: 'var(--wl-cyan-600)' },
  { value: 'teal', label: tr('Verde acqua'), swatch: 'oklch(60% 0.118 184.704)' },
  { value: 'emerald', label: tr('Verde'), swatch: 'oklch(59.6% 0.145 163.225)' },
  { value: 'green', label: tr('Verde prato'), swatch: 'var(--wl-green-600)' },
  { value: 'indigo', label: tr('Indaco'), swatch: 'oklch(51.1% 0.262 276.966)' },
  { value: 'violet', label: tr('Viola'), swatch: 'oklch(54.1% 0.281 293.009)' },
  { value: 'purple', label: tr('Porpora'), swatch: 'var(--wl-purple-600)' },
  { value: 'fuchsia', label: tr('Fucsia'), swatch: 'var(--wl-fuchsia-600)' },
  { value: 'rose', label: tr('Rosa'), swatch: 'oklch(58.6% 0.253 17.585)' },
  { value: 'red', label: tr('Rosso'), swatch: 'var(--wl-red-600)' },
  { value: 'orange', label: tr('Arancio'), swatch: 'oklch(64.6% 0.222 41.116)' },
  { value: 'amber', label: tr('Ambra'), swatch: 'var(--wl-amber-600)' },
  { value: 'slate', label: tr('Ardesia'), swatch: 'var(--wl-slate-600)' }
];

export const CORNERS: Array<{ value: Corners; label: string }> = [
  { value: 'sharp', label: tr('Nitidi') },
  { value: 'normal', label: tr('Normali') },
  { value: 'round', label: tr('Arrotondati') }
];

export const SIDEBAR_STYLES: Array<{ value: SidebarStyle; label: string }> = [
  { value: 'neutral', label: tr('Neutra') },
  { value: 'tint', label: tr('Tinta') },
  { value: 'dark', label: tr('Scura') }
];

export const FONTS: Array<{ value: FontChoice; label: string }> = [
  { value: 'system', label: tr('Sistema') },
  { value: 'readable', label: tr('Leggibile') },
  { value: 'serif', label: tr('Con grazie') },
  { value: 'mono', label: tr('Monospazio') }
];

export const TOGGLES: Array<{ value: Toggle; label: string }> = [
  { value: 'on', label: tr('Sì') },
  { value: 'off', label: tr('No') }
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
export const IDLE_DIM_OPTIONS = [0, 1, 2, 5, 10, 15, 30, 60] as const;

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
  const [corners, setCorners] = usePreference<Corners>(UI_KEYS.corners, 'normal');
  const [sidebar, setSidebar] = usePreference<SidebarStyle>(UI_KEYS.sidebar, 'neutral');
  const [font, setFont] = usePreference<FontChoice>(UI_KEYS.font, 'system');
  const [zebra, setZebra] = usePreference<boolean>(UI_KEYS.zebra, false);
  const [rowNumbers, setRowNumbers] = usePreference<boolean>(UI_KEYS.rowNumbers, true);
  const [reduceMotion, setReduceMotion] = usePreference<boolean>(UI_KEYS.reduceMotion, false);
  const [loginScene, setLoginScene] = usePreference<SceneChoice>(UI_KEYS.loginScene, 'grid');
  const [scrollBoxes, setScrollBoxes] = usePreference<boolean>(UI_KEYS.scrollBoxes, true);
  const [startPage, setStartPage] = usePreference<string>(UI_KEYS.startPage, '/');
  const [pageSize, setPageSize] = usePreference<number>(UI_KEYS.pageSize, 50);
  const [navMini, setNavMini] = usePreference<boolean>(UI_KEYS.navMini, false);
  /** Voci del menu laterale: espanse o, come all'inizio, collassate sotto il titolo della sezione. */
  const [navExpanded, setNavExpanded] = usePreference<boolean>(UI_KEYS.navExpanded, false);
  /** Sezioni (il loro `base`) che fanno il contrario di `navExpanded`. */
  const [navChanged, setNavChanged] = usePreference<string[]>(UI_KEYS.navChanged, []);
  const [idleDimMinutes, setIdleDimMinutes] = usePreference<number>(UI_KEYS.idleDimMinutes, 0);
  /** Dopo l'oscuramento si chiede la password */
  const [idleLock, setIdleLock] = usePreference<boolean>(UI_KEYS.idleLock, false);
  return {
    theme: pick(theme, THEMES, 'light'), setTheme,
    accent: pick(accent, ACCENTS, 'sky'), setAccent,
    density: pick(density, DENSITIES, 'normal'), setDensity,
    text: pick(text, TEXT_SIZES, 'md'), setText,
    width: pick(width, WIDTHS, 'normal'), setWidth,
    corners: pick(corners, CORNERS, 'normal'), setCorners,
    sidebar: pick(sidebar, SIDEBAR_STYLES, 'neutral'), setSidebar,
    font: pick(font, FONTS, 'system'), setFont,
    zebra: zebra === true, setZebra,
    rowNumbers: rowNumbers !== false, setRowNumbers,
    reduceMotion: reduceMotion === true, setReduceMotion,
    loginScene: pick(loginScene, LOGIN_SCENES, 'grid'), setLoginScene,
    scrollBoxes: scrollBoxes !== false, setScrollBoxes,
    startPage: typeof startPage === 'string' && startPage.startsWith('/') ? startPage : '/', setStartPage,
    pageSize: (PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : 50, setPageSize,
    navMini: navMini === true, setNavMini,
    // Cambiando la scelta generale si riparte da quella, per ogni sezione
    navExpanded: navExpanded === true, setNavExpanded: (v: boolean) => { setNavExpanded(v); setNavChanged([]); },
    navChanged: Array.isArray(navChanged) ? navChanged : [], setNavChanged,
    idleDimMinutes: (IDLE_DIM_OPTIONS as readonly number[]).includes(idleDimMinutes) ? idleDimMinutes : 0, setIdleDimMinutes,
    idleLock: idleLock === true, setIdleLock
  };
}

/** true se il sistema operativo chiede il tema scuro; reagisce subito quando il sistema cambia tema. */
function useSystemDark(enabled: boolean): boolean {
  const query = '(prefers-color-scheme: dark)';
  const read = () => typeof window !== 'undefined' && window.matchMedia(query).matches;
  const [dark, setDark] = useState(read);
  useEffect(() => {
    if (!enabled) return;
    const mq = window.matchMedia(query);
    setDark(mq.matches);
    const on = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [enabled]);
  return enabled && dark;
}

const LOOK_ATTRS = ['data-theme', 'data-variant', 'data-accent', 'data-density', 'data-text', 'data-width', 'data-corners', 'data-sidebar', 'data-font', 'data-zebra', 'data-motion'] as const;

/** Tema scelto → tema di base (chiaro o scuro) e variante: Carta è un chiaro, Grafite e OLED sono scuri. */
const BASE_THEME: Record<Exclude<Theme, 'system'>, { theme: string; variant: string }> = {
  light: { theme: 'light', variant: 'none' }, warm: { theme: 'light', variant: 'warm' },
  dark: { theme: 'dark', variant: 'none' }, graphite: { theme: 'dark', variant: 'graphite' }, oled: { theme: 'dark', variant: 'oled' },
  contrast: { theme: 'contrast', variant: 'none' }
};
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
  const base = BASE_THEME[effective as Exclude<Theme, 'system'>] ?? BASE_THEME.light;
  useEffect(() => {
    if (!ready) return;
    const attrs: Record<(typeof LOOK_ATTRS)[number], string> = {
      'data-theme': base.theme, 'data-variant': base.variant, 'data-accent': p.accent, 'data-density': p.density, 'data-text': p.text, 'data-width': p.width,
      'data-corners': p.corners, 'data-sidebar': p.sidebar, 'data-font': p.font, 'data-zebra': p.zebra ? 'on' : 'off', 'data-motion': p.reduceMotion ? 'reduced' : 'normal'
    };
    for (const [k, v] of Object.entries(attrs)) document.documentElement.setAttribute(k, v);
    rememberScene(p.loginScene, p.reduceMotion);
    try { localStorage.setItem(BOOT_KEY, JSON.stringify({ ...attrs, system: p.theme === 'system' })); } catch { /* memoria del browser non disponibile */ }
  }, [ready, base.theme, base.variant, p.theme, p.accent, p.density, p.text, p.width, p.corners, p.sidebar, p.font, p.zebra, p.reduceMotion, p.loginScene]);
}
