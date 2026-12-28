// Prepara Wattly.exe da Electron già scaricato, controllato ed estratto. Aggiunge alla cartella del programma:
//   electron/            Electron con il nostro nome, la nostra icona e le funzioni che non servono spente
//   desktop/*.mjs        la finestra; server, node/node.exe, scripts/tieni-acceso.mjs e wattly.ico ci devono essere già (installer/prepara_pacchetto.mjs)
// Nessun pacchetto in più: le funzioni di Electron si spengono cambiando i byte previsti apposta, icona e nome con le funzioni di Windows.
// Uso:  node desktop/prepara.mjs <cartella di Electron per Windows x64> <cartella del programma>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Lingue di Windows che Wattly parla; le altre ricadono su quella inglese. */
const LANGUAGES = ['it.pak', 'en-US.pak'];
/**
 * Funzioni di Electron, nell'ordine di build/fuses/fuses.json5: 1 accesa, 0 spenta. Se una versione nuova ne aggiunge, ci si ferma:
 * vanno decise. Le due di asar restano spente: il pacchetto non è un archivio, perché in chiaro lì accanto c'è anche il server.
 */
const FUSES = {
  run_as_node: 0, // Wattly.exe non diventa un `node` per chiunque: il server ha il suo
  cookie_encryption: 1,
  node_options: 0, // niente codice caricato da NODE_OPTIONS
  node_cli_inspect: 0, // niente --inspect
  embedded_asar_integrity_validation: 0,
  only_load_app_from_asar: 0,
  load_browser_process_specific_v8_snapshot: 0,
  grant_file_protocol_extra_privileges: 0, // nessuna pagina si apre da file://
  wasm_trap_handlers: 1
};
const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';

/** Il byte di ogni funzione sta dopo la sentinella, la versione dell'elenco (1) e quante sono. */
export function setFuses(exe) {
  const data = fs.readFileSync(exe);
  const at = data.indexOf(SENTINEL);
  if (at < 0 || data.indexOf(SENTINEL, at + 1) >= 0) throw new Error('Electron non riconosciuto: elenco delle funzioni non trovato');
  const values = Object.values(FUSES);
  const [version, count] = [data[at + SENTINEL.length], data[at + SENTINEL.length + 1]];
  if (version !== 1 || count !== values.length) throw new Error(`Elenco delle funzioni di Electron diverso dal previsto (versione ${version}, ${count} funzioni): aggiornare FUSES`);
  const from = at + SENTINEL.length + 2;
  if (!/^[01]+$/.test(data.toString('latin1', from, from + count))) throw new Error('Una funzione di Electron non c\'è più: aggiornare FUSES');
  data.write(values.join(''), from, 'latin1');
  fs.writeFileSync(exe, data);
}

const align = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
/** Un nodo di VS_VERSIONINFO: `value` è un testo, dati, o niente. */
function node(key, value, children = []) {
  const isText = typeof value === 'string';
  const data = isText ? Buffer.from(`${value}\0`, 'utf16le') : value ?? Buffer.alloc(0);
  const head = Buffer.alloc(6);
  const body = Buffer.concat([align(Buffer.concat([head, Buffer.from(`${key}\0`, 'utf16le')])), ...(children.length ? [align(data), ...children.map(align)] : [data])]);
  body.writeUInt16LE(body.length, 0);
  body.writeUInt16LE(isText ? data.length / 2 : data.length, 2);
  body.writeUInt16LE(value instanceof Buffer ? 0 : 1, 4);
  return body;
}
/** Nome e versione che Windows mostra in Gestione attività e nelle proprietà del file. */
function versionResource(version) {
  const [a, b, c] = version.split('.').map(Number);
  const fixed = Buffer.alloc(52);
  [0xFEEF04BD, 0x10000, a * 65536 + b, c * 65536, a * 65536 + b, c * 65536, 0x3F, 0, 0x40004, 1].forEach((n, i) => { fixed.writeUInt32LE(n, i * 4); });
  const strings = { CompanyName: 'Danny Perondi', FileDescription: 'Wattly', FileVersion: version, InternalName: 'Wattly', LegalCopyright: 'MIT. Electron: Copyright (C) GitHub, Inc.', OriginalFilename: 'Wattly.exe', ProductName: 'Wattly', ProductVersion: version };
  return node('VS_VERSION_INFO', fixed, [
    node('StringFileInfo', undefined, [node('040904b0', undefined, Object.entries(strings).map(([k, v]) => node(k, v)))]),
    node('VarFileInfo', undefined, [node('Translation', Buffer.from([0x09, 0x04, 0xB0, 0x04]))])
  ]);
}

const UPDATE = `$ErrorActionPreference = 'Stop'
$k = Add-Type -Name K -Namespace Wattly -PassThru -MemberDefinition @'
[DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] public static extern IntPtr BeginUpdateResource(string file, bool delete);
[DllImport("kernel32", SetLastError = true)] public static extern bool UpdateResource(IntPtr h, IntPtr type, IntPtr id, ushort lang, byte[] data, int size);
[DllImport("kernel32", SetLastError = true)] public static extern bool EndUpdateResource(IntPtr h, bool discard);
'@
$h = $k::BeginUpdateResource($env:WATTLY_EXE, $false)
$ok = $h -ne [IntPtr]::Zero
foreach ($r in $env:WATTLY_RISORSE.Split('*')) { $t, $i, $f = $r.Split('|'); $d = [IO.File]::ReadAllBytes($f); $ok = $k::UpdateResource($h, [IntPtr][int]$t, [IntPtr][int]$i, 1033, $d, $d.Length) -and $ok }
$ok = $k::EndUpdateResource($h, -not $ok) -and $ok
if ($ok) { 'RISORSE OK' }`;

/** Tipi di risorsa di Windows: 3 immagine di un'icona, 14 elenco delle immagini, 16 versione. Numeri e lingua sono quelli di electron.exe. */
function setResources(exe, icon, version) {
  const ico = fs.readFileSync(icon);
  const count = ico.readUInt16LE(4);
  const group = Buffer.alloc(6 + 14 * count);
  ico.copy(group, 0, 0, 6);
  const items = [];
  for (let i = 0; i < count; i++) {
    const from = 6 + 16 * i;
    ico.copy(group, 6 + 14 * i, from, from + 12);
    group.writeUInt16LE(i + 1, 6 + 14 * i + 12);
    items.push([3, i + 1, ico.subarray(ico.readUInt32LE(from + 12), ico.readUInt32LE(from + 12) + ico.readUInt32LE(from + 8))]);
  }
  items.push([14, 1, group], [16, 1, versionResource(version)]);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_risorse_'));
  try {
    const list = items.map(([type, id, data]) => {
      const file = path.join(tmp, `${type}_${id}`);
      fs.writeFileSync(file, data);
      return `${type}|${id}|${file}`;
    });
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(UPDATE, 'utf16le').toString('base64')], {
      env: { ...process.env, WATTLY_EXE: exe, WATTLY_RISORSE: list.join('*') }, encoding: 'utf8', windowsHide: true
    });
    if (!r.stdout?.includes('RISORSE OK')) throw new Error(`Nome e icona non scritti in ${exe}: ${r.stderr || r.stdout || r.error?.message}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/** @param {string} electron cartella di Electron @param {string} out cartella del programma */
export function prepareDesktop(electron, out) {
  const own = import.meta.dirname;
  const { version } = JSON.parse(fs.readFileSync(path.join(own, '..', 'package.json'), 'utf8'));
  const dest = path.join(out, 'electron');
  const skip = new Set(['electron.d.ts', path.join('resources', 'default_app.asar')]);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(electron, dest, {
    recursive: true,
    filter: (from) => {
      const name = path.relative(electron, from);
      return !skip.has(name) && (path.dirname(name) !== 'locales' || LANGUAGES.includes(path.basename(name)));
    }
  });
  const exe = path.join(dest, 'Wattly.exe');
  fs.renameSync(path.join(dest, 'electron.exe'), exe);
  // Prima le risorse: Windows riscrive il file
  setResources(exe, path.join(out, 'wattly.ico'), version);
  setFuses(exe);
  fs.mkdirSync(path.join(dest, 'resources', 'app'), { recursive: true });
  fs.writeFileSync(path.join(dest, 'resources', 'app', 'package.json'), `${JSON.stringify({ name: 'wattly', productName: 'Wattly', version, main: '../../../desktop/main.mjs' }, null, 2)}\n`);
  fs.mkdirSync(path.join(out, 'desktop'), { recursive: true });
  for (const f of ['main.mjs', 'finestra.mjs']) fs.copyFileSync(path.join(own, f), path.join(out, 'desktop', f));
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [electron, out] = process.argv.slice(2).map((d) => path.resolve(d));
  if (!out || !fs.existsSync(path.join(electron, 'electron.exe'))) throw new Error('Indicare la cartella di Electron per Windows x64 (con electron.exe) e quella del programma');
  prepareDesktop(electron, out);
  console.log(`Wattly.exe pronto in ${path.join(out, 'electron')}`);
}
