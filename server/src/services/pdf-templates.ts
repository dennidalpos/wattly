import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, TEMPLATES_DIR } from '../db/connection.js';

/**
 * Templates of the data collection sheet. On a new installation they are generated with Edge (about 20 seconds):
 * a separate process does it, so the server answers right away. Routes that need a template await `templatesReady()`.
 */
const FILES = ['modulo-privati-luce-gas-v3.pdf', 'modulo-business-luce-gas-v3.pdf'];
const BUILDER = path.resolve(import.meta.dirname, '../pdf/build-moduli-v3.mjs');

let pending: Promise<void> = Promise.resolve();

/** Called once at startup: generates the templates if one is missing. A failure is logged and does not stop the server. */
export function ensureUniversalTemplates(): void {
  if (FILES.every((f) => fs.existsSync(path.join(TEMPLATES_DIR, f)))) return;
  console.log('[PDF] Preparing the PDF templates (up to 20 seconds, first start only)…');
  pending = new Promise((resolve) => {
    execFile(
      process.execPath,
      [BUILDER],
      { env: { ...process.env, APP_DATA_DIR: DATA_DIR }, windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
      (err, _stdout, stderr) => {
        if (err) console.warn('[PDF] Templates not generated:', (stderr || err.message).trim());
        else console.log('[PDF] Templates ready');
        resolve();
      }
    );
  });
}

/** Resolves when no template is being generated (immediately if they already exist). */
export const templatesReady = (): Promise<void> => pending;