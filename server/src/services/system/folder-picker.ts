/**
 * Selettore cartelle per le impostazioni di backup/ripristino (solo Amministratore):
 * - se la richiesta arriva dallo stesso PC Windows su cui gira Wattly (`isThisPc`), apre il dialogo nativo Windows
 *   (`FolderBrowserDialog`) in primo piano tramite PowerShell `-STA`, senza finestra console e passando i parametri via env;
 * - da un altro PC in LAN (o su OS non Windows) fornisce un elenco sicuro di unità e sottocartelle reali per il modale in-app.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';
import { DATA_DIR } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { isThisPc } from '../../middleware/this-pc.js';

export const canPickNativeFolder = (req: Request): boolean => process.platform === 'win32' && isThisPc(req);

let pickerOpen = false;

const PICKER_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedToolWindow
$owner.Width = 1
$owner.Height = 1
$owner.Opacity = 0
$owner.Show()
$owner.Activate()
try {
  $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
  $dlg.Description = if ($env:WATTLY_PICK_TITLE) { $env:WATTLY_PICK_TITLE } else { 'Scegli una cartella' }
  $dlg.ShowNewFolderButton = $true
  if ($dlg.PSObject.Properties['UseDescriptionForTitle']) { $dlg.UseDescriptionForTitle = $true }
  if ($env:WATTLY_PICK_DIR -and (Test-Path -LiteralPath $env:WATTLY_PICK_DIR -PathType Container)) {
    $dlg.SelectedPath = $env:WATTLY_PICK_DIR
  }
  $res = $dlg.ShowDialog($owner)
  if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {
    [Console]::Out.Write($dlg.SelectedPath)
  }
} finally {
  $owner.Close()
  $owner.Dispose()
}
`;

/** Apre il selettore cartelle nativo di Windows. Rifiuta se ne è già aperto un altro. */
export function pickWindowsFolder(
  initialDir?: string,
  title?: string,
  signal?: AbortSignal
): Promise<{ cancelled: boolean; path?: string }> {
  if (process.platform !== 'win32') {
    throw new HttpError(403, 'Il selettore nativo di Windows è disponibile solo sul PC Windows su cui gira Wattly');
  }
  if (pickerOpen) {
    throw new HttpError(409, 'È già aperta una finestra di scelta cartella: completala o chiudila prima di aprirne un\'altra');
  }
  pickerOpen = true;
  const encoded = Buffer.from(PICKER_SCRIPT, 'utf16le').toString('base64');
  const startDir = initialDir && path.isAbsolute(initialDir) && fs.existsSync(initialDir) ? initialDir : '';
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded],
      {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          WATTLY_PICK_DIR: startDir,
          WATTLY_PICK_TITLE: (title || 'Scegli la cartella').slice(0, 120)
        }
      }
    );
    let out = '';
    let err = '';
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      pickerOpen = false;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const kill = () => {
      try { child.kill(); } catch { /* già chiuso */ }
    };
    const onAbort = () => {
      kill();
      finish(() => resolve({ cancelled: true }));
    };
    const timer = setTimeout(() => {
      kill();
      finish(() => reject(new HttpError(408, 'Tempo scaduto per la scelta della cartella')));
    }, 5 * 60_000);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { err = `${err}${String(d)}`.slice(-1000); });
    child.once('error', (e) => finish(() => reject(new HttpError(500, `Impossibile aprire la finestra di Windows: ${e.message}`))));
    child.once('close', (code) => {
      const picked = out.trim();
      if (code !== 0 && !picked) {
        if (err) console.error('[FolderPicker]', err);
        finish(() => reject(new HttpError(500, 'La finestra di scelta cartella si è chiusa con un errore')));
        return;
      }
      finish(() => resolve(picked ? { cancelled: false, path: picked } : { cancelled: true }));
    });
  });
}

/** Apre una cartella locale esistente in Esplora file di Windows. */
export function openInExplorer(dirPath: string): void {
  if (process.platform !== 'win32') {
    throw new HttpError(403, 'Disponibile solo sul PC Windows su cui gira Wattly');
  }
  const resolved = path.resolve(dirPath || '');
  if (!path.isAbsolute(resolved) || !fs.existsSync(resolved)) {
    throw new HttpError(404, 'La cartella non esiste ancora su questo PC');
  }
  const stat = fs.lstatSync(resolved);
  if (!stat.isDirectory()) {
    throw new HttpError(400, 'Il percorso indicato non è una cartella');
  }
  const child = spawn('explorer.exe', [resolved], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
}

function listWindowsDrives(): string[] {
  const drives: string[] = [];
  for (let code = 65; code <= 90; code++) {
    const root = `${String.fromCharCode(code)}:\\`;
    try {
      if (fs.existsSync(root)) drives.push(root);
    } catch { /* unità non pronta */ }
  }
  return drives;
}

const isInsideData = (candidate: string): boolean => {
  const rel = path.relative(path.resolve(DATA_DIR), path.resolve(candidate));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};

export interface DirectoryListing {
  path: string;
  parent: string | null;
  drives: string[];
  dirs: Array<{ name: string; path: string; restricted?: boolean }>;
}

/** Elenca unità e sottocartelle reali sul server per il fallback LAN del selettore cartelle. */
export function listServerDirectories(rawPath = ''): DirectoryListing {
  const drives = process.platform === 'win32' ? listWindowsDrives() : ['/'];
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return {
      path: '',
      parent: null,
      drives,
      dirs: drives.map((d) => ({ name: d, path: d }))
    };
  }
  if (!path.isAbsolute(trimmed)) {
    throw new HttpError(400, 'Serve il percorso completo della cartella');
  }
  let real: string;
  try {
    real = fs.realpathSync.native(trimmed);
  } catch {
    throw new HttpError(404, 'La cartella non esiste o non è accessibile');
  }
  const root = path.parse(real).root;
  const parent = path.resolve(real) === path.resolve(root) ? '' : path.dirname(real);
  let names: string[];
  try {
    names = fs.readdirSync(real);
  } catch {
    throw new HttpError(403, 'Accesso negato a questa cartella');
  }
  const dirs: DirectoryListing['dirs'] = [];
  for (const name of names) {
    const full = path.join(real, name);
    try {
      const s = fs.lstatSync(full);
      if (!s.isDirectory() || s.isSymbolicLink()) continue;
      dirs.push({ name, path: full, restricted: isInsideData(full) || undefined });
    } catch { /* voce non leggibile */ }
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, 'it', { sensitivity: 'base' }));
  return { path: real, parent, drives, dirs };
}
