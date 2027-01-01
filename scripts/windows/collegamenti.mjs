// Collegamenti della versione in ZIP, che non ha un installatore: desktop, menu Start e, se lo si chiede, avvio con Windows.
// Hanno un nome diverso da quelli del Setup: chi ha tutti e due non se li vede cambiare, e qui si tolgono solo questi.
//   node collegamenti.mjs            chiede che cosa fare
//   node collegamenti.mjs --crea     desktop e menu Start (toglie l'avvio con Windows, se c'era)
//   node collegamenti.mjs --avvio    anche l'avvio con Windows, senza aprire il browser
//   node collegamenti.mjs --togli    li toglie tutti
// WATTLY_COLLEGAMENTI_IN = cartella in cui crearli al posto di quelle di Windows, per le prove.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { text } from '../tieni-acceso.mjs';

const APP = path.resolve(import.meta.dirname, '..', '..');

// Passato in chiaro e con i valori nell'ambiente, come in folder-picker.ts: gli antivirus diffidano di -EncodedCommand e -ExecutionPolicy Bypass
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$base = $env:WATTLY_COLLEGAMENTI_IN
$desktop, $programs, $startup = 'Desktop', 'Programs', 'Startup' | ForEach-Object { if ($base) { Join-Path $base $_ } else { [Environment]::GetFolderPath($_) } }
$name = 'Wattly nel browser'
$menu = Join-Path $programs $name
$links = "$desktop\\$name.lnk", "$menu\\$name.lnk", "$menu\\Chiudi Wattly.lnk", "$menu\\Dati di Wattly.lnk", "$startup\\$name.lnk"
foreach ($l in $links) { if (Test-Path -LiteralPath $l) { Remove-Item -LiteralPath $l } }
if ((Test-Path -LiteralPath $menu) -and -not (Get-ChildItem -LiteralPath $menu -Force)) { Remove-Item -LiteralPath $menu }
if ($env:WATTLY_COSA -eq '--togli') { exit 0 }
$shell = New-Object -ComObject WScript.Shell
function New-Link($file, $target, $arguments) {
  $null = New-Item -ItemType Directory -Force (Split-Path $file)
  $s = $shell.CreateShortcut($file)
  $s.TargetPath = $target
  $s.Arguments = $arguments
  $s.WorkingDirectory = $env:WATTLY_APP
  if ($arguments) { $s.IconLocation = "$env:WATTLY_APP\\wattly.ico"; $s.WindowStyle = 7 }
  $s.Save()
}
$node = "$env:WATTLY_APP\\node\\node.exe"
$start = '"' + $env:WATTLY_APP + '\\scripts\\windows\\avvia_installato.mjs"'
New-Link $links[0] $node $start
New-Link $links[1] $node $start
New-Link $links[2] $node "$start --chiudi"
New-Link $links[3] "$env:LOCALAPPDATA\\Wattly" ''
if ($env:WATTLY_COSA -eq '--avvio') { New-Link $links[4] $node "$start --senza-browser" }
`.trim();

async function ask() {
  console.log(text('COLLEGAMENTI DI WATTLY\n\n  1  Desktop e menu Start\n  2  Desktop e menu Start, e Wattly si avvia quando accedo a Windows\n  3  Togli i collegamenti\n  Invio  Non fare niente\n',
    'WATTLY SHORTCUTS\n\n  1  Desktop and Start menu\n  2  Desktop and Start menu, and start Wattly when I sign in to Windows\n  3  Remove the shortcuts\n  Enter  Do nothing\n'));
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(text('Scelta: ', 'Choice: '))).trim();
  rl.close();
  return { 1: '--crea', 2: '--avvio', 3: '--togli' }[answer];
}

const what = process.argv[2] ?? await ask();
if (!what) console.log(text('Non è cambiato niente.', 'Nothing has changed.'));
else if (!['--crea', '--avvio', '--togli'].includes(what)) {
  console.error(text(`Comando sconosciuto: ${what}`, `Unknown command: ${what}`));
  process.exitCode = 1;
} else {
  // Il collegamento ai dati apre la cartella anche prima del primo avvio
  if (what !== '--togli') fs.mkdirSync(path.join(process.env.LOCALAPPDATA ?? '', 'Wattly'), { recursive: true });
  const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { env: { ...process.env, WATTLY_APP: APP, WATTLY_COSA: what }, encoding: 'utf8', windowsHide: true });
  if (r.status === 0) console.log(what === '--togli' ? text('Collegamenti tolti.', 'Shortcuts removed.') : text('Collegamenti creati.', 'Shortcuts created.'));
  else {
    console.error(text('Collegamenti non riusciti: un antivirus può averli fermati. Wattly funziona lo stesso da "Avvia Wattly".', 'Shortcuts failed: an antivirus may have stopped them. Wattly still works from "Avvia Wattly".'));
    console.error(r.stderr || r.error?.message || '');
    process.exitCode = 1;
  }
}
