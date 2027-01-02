// Un programma di Windows avviato su un desktop che non si vede: le sue finestre e i suoi messaggi sono veri, ma sullo schermo non compare
// niente. Lo tiene un PowerShell che risponde una riga per ogni comando. Il programma e quelli che avvia stanno in un «job»: quando
// PowerShell finisce, anche perché la prova è stata interrotta (il suo ingresso si chiude), Windows chiude solo quelli.
import { spawn } from 'node:child_process';
import readline from 'node:readline';

const CSHARP = String.raw`
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class Finestra {
  public long hwnd { get; set; }
  public string cls { get; set; }
  public string title { get; set; }
  public bool visible { get; set; }
}

public static class Nascosto {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct STARTUPINFO { public int cb; public string reserved, desktop, title; public int x, y, w, h, cx, cy, fill, flags; public short show, cb2; public IntPtr r2, i, o, e; }
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_INFORMATION { public IntPtr process, thread; public int pid, tid; }
  delegate bool EnumProc(IntPtr h, IntPtr p);

  [DllImport("user32", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, uint access, IntPtr security);
  [DllImport("user32")] static extern bool CloseDesktop(IntPtr d);
  [DllImport("user32", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr d);
  [DllImport("user32")] static extern bool EnumDesktopWindows(IntPtr d, EnumProc f, IntPtr p);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int max);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32", SetLastError = true)] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, StringBuilder line, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr security, IntPtr name);
  [DllImport("kernel32", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int what, IntPtr data, int size);
  [DllImport("kernel32", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int what, IntPtr data, int size, IntPtr used);
  [DllImport("kernel32", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32")] static extern int ResumeThread(IntPtr t);
  [DllImport("kernel32")] static extern bool TerminateProcess(IntPtr p, int code);
  [DllImport("kernel32")] static extern bool GetExitCodeProcess(IntPtr p, out int code);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);

  // Gestore dei riavvii di Windows: quello che usa anche un installatore per sapere chi tiene un file
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct RM_PROCESS_INFO {
    public int pid; public System.Runtime.InteropServices.ComTypes.FILETIME started;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string service;
    public int type; public uint status, session; [MarshalAs(UnmanagedType.Bool)] public bool restartable;
  }
  [DllImport("rstrtmgr", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint session, int flags, StringBuilder key);
  [DllImport("rstrtmgr", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint session, uint files, string[] names, uint apps, IntPtr a, uint services, IntPtr s);
  [DllImport("rstrtmgr")] static extern int RmGetList(uint session, out uint needed, ref uint count, [In, Out] RM_PROCESS_INFO[] info, ref uint reasons);
  [DllImport("rstrtmgr")] static extern int RmEndSession(uint session);

  static IntPtr desktop, job, process;

  static void Must(bool ok, string what) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error(), what + ": errore " + Marshal.GetLastWin32Error()); }

  public static void Start(string name, string line) {
    desktop = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
    Must(desktop != IntPtr.Zero, "CreateDesktop");
    job = CreateJobObject(IntPtr.Zero, IntPtr.Zero);
    Must(job != IntPtr.Zero, "CreateJobObject");
    // JOBOBJECT_EXTENDED_LIMIT_INFORMATION a 64 bit: solo «chiudi tutto con l'ultimo riferimento al job»
    IntPtr limits = Marshal.AllocHGlobal(144);
    for (int i = 0; i < 144; i++) Marshal.WriteByte(limits, i, 0);
    Marshal.WriteInt32(limits, 16, 0x2000);
    Must(SetInformationJobObject(job, 9, limits, 144), "SetInformationJobObject");
    Marshal.FreeHGlobal(limits);
    STARTUPINFO si = new STARTUPINFO();
    si.cb = Marshal.SizeOf(si);
    si.desktop = name;
    PROCESS_INFORMATION pi;
    // Sospeso finché non è nel job: nessun processo suo può nascerne fuori
    Must(CreateProcess(null, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, false, 4, IntPtr.Zero, null, ref si, out pi), "CreateProcess");
    process = pi.process;
    bool inside = AssignProcessToJobObject(job, process);
    if (!inside) TerminateProcess(process, 1); else ResumeThread(pi.thread);
    CloseHandle(pi.thread);
    Must(inside, "AssignProcessToJobObject");
  }

  public static Finestra[] Windows() {
    List<Finestra> all = new List<Finestra>();
    EnumDesktopWindows(desktop, delegate (IntPtr h, IntPtr p) {
      StringBuilder c = new StringBuilder(256), t = new StringBuilder(256);
      GetClassName(h, c, 256);
      GetWindowText(h, t, 256);
      all.Add(new Finestra { hwnd = h.ToInt64(), cls = c.ToString(), title = t.ToString(), visible = IsWindowVisible(h) });
      return true;
    }, IntPtr.Zero);
    return all.ToArray();
  }

  // Un messaggio arriva solo da un thread dello stesso desktop, e a uno senza finestre lo si può cambiare: ne serve uno nuovo
  public static bool Post(long hwnd, uint message, long w) {
    bool sent = false;
    Thread t = new Thread(delegate () { sent = SetThreadDesktop(desktop) && PostMessage(new IntPtr(hwnd), message, new IntPtr(w), IntPtr.Zero); });
    t.Start();
    t.Join();
    return sent;
  }

  public static int Active() {
    IntPtr data = Marshal.AllocHGlobal(48);
    try { Must(QueryInformationJobObject(job, 1, data, 48, IntPtr.Zero), "QueryInformationJobObject"); return Marshal.ReadInt32(data, 40); } finally { Marshal.FreeHGlobal(data); }
  }
  /** Nome e PID dei programmi che tengono aperto il file in questo momento. */
  public static string[] Holders(string file) {
    uint session;
    int e = RmStartSession(out session, 0, new StringBuilder(33));
    if (e != 0) throw new Win32Exception(e, "RmStartSession: errore " + e);
    try {
      e = RmRegisterResources(session, 1, new string[] { file }, 0, IntPtr.Zero, 0, IntPtr.Zero);
      if (e != 0) throw new Win32Exception(e, "RmRegisterResources: errore " + e);
      uint needed, count = 32, reasons = 0;
      RM_PROCESS_INFO[] info = new RM_PROCESS_INFO[count];
      e = RmGetList(session, out needed, ref count, info, ref reasons);
      if (e != 0) throw new Win32Exception(e, "RmGetList: errore " + e);
      string[] all = new string[count];
      for (int i = 0; i < count; i++) all[i] = info[i].name + (info[i].service == "" ? "" : " (" + info[i].service + ")") + " PID " + info[i].pid;
      return all;
    } finally { RmEndSession(session); }
  }
  /** 259 finché è acceso. */
  public static int ExitCode() { int code; GetExitCodeProcess(process, out code); return code; }

  public static void Close() {
    if (process != IntPtr.Zero) CloseHandle(process);
    if (job != IntPtr.Zero) CloseHandle(job);
    if (desktop != IntPtr.Zero) CloseDesktop(desktop);
  }
}
`;

const SCRIPT = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
${CSHARP}
'@
try {
  [Nascosto]::Start($env:NASCOSTO_DESKTOP, $env:NASCOSTO_COMANDO)
  'PRONTO'
  while ($null -ne ($line = [Console]::In.ReadLine())) {
    $c = $line.Split(' ')
    if ($c[0] -eq 'finestre') { ConvertTo-Json -Compress -InputObject @([Nascosto]::Windows()) }
    elseif ($c[0] -eq 'manda') { ConvertTo-Json ([Nascosto]::Post([long]$c[1], [uint32]$c[2], [long]$c[3])) }
    elseif ($c[0] -eq 'stato') { ConvertTo-Json -Compress @{ active = [Nascosto]::Active(); code = [Nascosto]::ExitCode() } }
    elseif ($c[0] -eq 'chi') { ConvertTo-Json -Compress -InputObject @(try { [Nascosto]::Holders([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($c[1]))) } catch { "non si sa: $_" }) }
    else { break }
  }
} finally { [Nascosto]::Close() }`;

/**
 * Avvia `exe` con `env` su un desktop nuovo. `windows` dà le finestre di quel desktop, `post` manda un messaggio a una di loro,
 * `holders` chi tiene aperto un file, `state` quanti processi del programma sono ancora accesi e il codice d'uscita del primo, `close` chiude quelli che restano.
 * @param {string} exe @param {NodeJS.ProcessEnv} env
 */
export function hiddenDesktop(exe, env) {
  const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')], {
    env: { ...env, NASCOSTO_DESKTOP: `wattly_prova_${process.pid}`, NASCOSTO_COMANDO: `"${exe}"` }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
  });
  let errors = '';
  proc.stderr.on('data', (d) => { errors += d; });
  proc.stdin.on('error', () => undefined);
  const lines = readline.createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  const exit = new Promise((resolve) => { proc.once('exit', resolve); });
  /** La prossima riga. Il tempo è largo: la prima comprende la compilazione, lenta sui PC di GitHub. */
  const read = async () => {
    let timer;
    const late = new Promise((_r, no) => { timer = setTimeout(() => { proc.kill(); no(new Error('desktop nascosto: nessuna risposta in 120 s')); }, 120_000); });
    try {
      const { value, done } = await Promise.race([lines.next(), late]);
      if (done) { await exit; throw new Error(`desktop nascosto chiuso: ${errors.slice(-1500)}`); }
      return value;
    } finally { clearTimeout(timer); }
  };
  const ready = read().then((l) => { if (l !== 'PRONTO') throw new Error(`desktop nascosto: ${l} ${errors.slice(-1500)}`); });
  ready.catch(() => undefined); // lo riceve il primo comando
  const ask = async (command) => { await ready; proc.stdin.write(`${command}\n`); return JSON.parse(await read()); };
  return {
    /** @returns {Promise<{ hwnd: number, cls: string, title: string, visible: boolean }[]>} */
    windows: () => ask('finestre'),
    /** @returns {Promise<boolean>} */
    post: (hwnd, message, w = 0) => ask(`manda ${hwnd} ${message} ${w}`),
    /** @returns {Promise<{ active: number, code: number }>} */
    state: () => ask('stato'),
    /** @returns {Promise<string[]>} */
    holders: (file) => ask(`chi ${Buffer.from(file).toString('base64')}`),
    async close() {
      proc.stdin.end();
      const timer = setTimeout(() => { proc.kill(); }, 20_000);
      await exit;
      clearTimeout(timer);
    }
  };
}
