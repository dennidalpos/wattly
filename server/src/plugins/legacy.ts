/**
 * TRANSITION, to be deleted when `server/src/private` has become modules in `<data>/moduli`: loads that folder as one more module, always on.
 * It keeps what it did before: suppliers are only added (`seedSuppliers`), rules in the database are not compared with its own.
 * Together with this file go: its two uses in `loader.ts`, `seedSuppliers` in `db/init.ts`, `WattlyPlugin` in `types.ts`, `builtIn` in `index.ts`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ActiveModule } from './index.js';
import type { WattlyPlugin } from './types.js';

export async function loadLegacy(): Promise<ActiveModule | null> {
  if (process.env.WATTLY_NO_LEGACY === '1') return null; // solo per le prove dei moduli
  const dir = path.resolve(import.meta.dirname, '..', 'private');
  const entry = ['index.js', 'index.ts'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
  if (!entry) return null;
  const { default: old } = (await import(pathToFileURL(entry).href)) as { default?: WattlyPlugin };
  if (!old) throw new Error(`${entry}: missing default export`);
  console.log(`[Moduli] Cartella privata del programma: ${old.name}`);
  const { name, portal, ...rest } = old;
  // I portali registrati finora hanno questo tipo
  return { id: 'server/src/private', name, version: '', builtIn: true, plugin: { ...rest, ...(portal ? { portal: { ...portal, adapter: 'filament-report' } } : {}) } };
}
