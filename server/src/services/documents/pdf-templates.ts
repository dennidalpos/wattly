import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, TEMPLATES_DIR } from '../../db/connection.js';
// @ts-expect-error ESM mjs module
import { formFingerprint, templateFingerprint } from '../../pdf/build-moduli-v3.mjs';

/**
 * Templates of the data collection sheet. On a new installation they are generated with Edge (about 20 seconds):
 * a separate process does it, so the server answers right away. Routes that need a template await `templatesReady()`.
 * Templates made by an earlier version of the program are generated again with the saved header, so new fields reach the PDF.
 */
const FILES = ['modulo-privati-luce-gas-v3.pdf', 'modulo-condomini-luce-gas-v3.pdf', 'modulo-business-luce-gas-v3.pdf'];
const BUILDER = path.resolve(import.meta.dirname, '../../pdf/build-moduli-v3.mjs');

let pending: Promise<void> = Promise.resolve();

/** Called once at startup: generates the templates if one is missing or old. A failure is logged and does not stop the server (old templates stay). */
export function ensureUniversalTemplates(): void {
  const paths = FILES.map((f) => path.join(TEMPLATES_DIR, f));
  const missing = paths.some((p) => !fs.existsSync(p));
  const current = formFingerprint();
  if (paths.every((p) => templateFingerprint(p) === current)) return;
  console.log(`[PDF] ${missing ? 'Preparing' : 'Updating'} the PDF templates (up to 20 seconds, only once)…`);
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