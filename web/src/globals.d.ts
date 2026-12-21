/** Valori messi da vite.config.ts al momento della compilazione. */
declare const __WATTLY_VERSION__: string;
declare const __WATTLY_CREDITS__: Array<{ name: string; version: string; license: string; part: 'web' | 'server'; dev: boolean }>;

/** Fogli di stile importati per il solo effetto (TypeScript 7 chiede la dichiarazione). */
declare module "*.css";
