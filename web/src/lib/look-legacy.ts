/*
 * Scelte di aspetto che non ci sono più: chi le aveva salvate passa a quella più vicina, leggendole.
 * Il valore salvato non si riscrive: vale così per le preferenze sul server, per un profilo ripristinato e per la copia del browser.
 * `public/theme-boot.js` ripete OLD_ACCENTS (è JavaScript caricato prima dell'interfaccia): la prova le tiene uguali.
 */

/** Carta era un chiaro, Grafite e OLED erano scuri. */
export const OLD_THEMES: Readonly<Record<string, string>> = { warm: 'light', graphite: 'dark', oled: 'dark' };

/** Il più vicino per tinta tra Azzurro (sky), Verde (emerald), Viola (violet), Arancio (orange) e Ardesia (slate). */
export const OLD_ACCENTS: Readonly<Record<string, string>> = {
  blue: 'sky', cyan: 'sky',
  teal: 'emerald', green: 'emerald',
  indigo: 'violet', purple: 'violet', fuchsia: 'violet',
  rose: 'orange', red: 'orange', amber: 'orange'
};

/** Spigoli, barra laterale e carattere non si leggono più; «Ripristina aspetto» toglie anche queste. */
export const OLD_LOOK_KEYS: readonly string[] = ['ui.corners', 'ui.sidebar', 'ui.font'];

/** Il valore di oggi di una scelta salvata; gli altri restano com'erano. */
export const fromOld = (map: Readonly<Record<string, string>>, v: unknown): unknown =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(map, v) ? map[v] : v;
