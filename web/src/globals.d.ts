/** Valori messi da vite.config.ts al momento della compilazione. */
declare const __WATTLY_VERSION__: string;
/** Numero di build e commit breve: vuoti se la compilazione non parte da un checkout git. */
declare const __WATTLY_BUILD__: string;
declare const __WATTLY_COMMIT__: string;
declare const __WATTLY_CREDITS__: Array<{ name: string; version: string; license: string; part: 'web' | 'server'; dev: boolean }>;

/** Fogli di stile importati per il solo effetto (TypeScript 7 chiede la dichiarazione). */
declare module "*.css";
/** Asset importati come URL da Vite (es. worker pdf.js locale). */
declare module "*?url" {
  const src: string;
  export default src;
}
