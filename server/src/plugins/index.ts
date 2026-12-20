/**
 * Loads the installation's private modules from `server/src/private/index.ts` (compiled: `index.js`), if present.
 * The folder is excluded from Git: the public project runs without it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { WattlyPlugin } from './types.js';

export type * from './types.js';

async function loadPlugin(): Promise<WattlyPlugin> {
  if (process.env.WATTLY_NO_PRIVATE === '1') return { name: 'none' };
  const dir = path.resolve(import.meta.dirname, '..', 'private');
  const entry = ['index.js', 'index.ts'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
  if (!entry) return { name: 'none' };
  const mod = (await import(pathToFileURL(entry).href)) as { default?: WattlyPlugin };
  if (!mod.default) throw new Error(`${entry}: missing default export`);
  console.log(`[Plugin] Private modules loaded: ${mod.default.name}`);
  return mod.default;
}

export const plugin: WattlyPlugin = await loadPlugin();
