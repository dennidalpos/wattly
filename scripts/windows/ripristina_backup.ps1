# Ripristino di Wattly da un backup completo (cartella creata dal backup automatico).
# Uso (PowerShell, dalla cartella del progetto, con Wattly CHIUSO):
#   .\scripts\windows\ripristina_backup.ps1 -Backup "D:\backup_wattly"                 -> usa la copia del database più recente
#   .\scripts\windows\ripristina_backup.ps1 -Backup "D:\backup_wattly" -Copia wattly_2027-01-10_130000.db
#   .\scripts\windows\ripristina_backup.ps1 -Backup "D:\backup_wattly" -Elenco         -> mostra le copie disponibili
# Versione installata (Setup.exe): lo script è in %LOCALAPPDATA%\Programs\Wattly\scripts\windows e ripristina %LOCALAPPDATA%\Wattly\data.
# Dai sorgenti, con APP_DATA_DIR impostata come per avviare Wattly, ripristina quella cartella.
# La cartella dati attuale viene rinominata in data_prima_del_ripristino_<data>, e Wattly la elimina da solo quando ha più di 7 giorni.
# Come dalla pagina: tutti devono entrare di nuovo, e resta acceso solo un modulo acceso anche adesso e con gli stessi file. Serve Node.
# Da Wattly acceso si può fare anche in Impostazioni > Copie di sicurezza: questo script serve quando Wattly non si apre.
# Se il ripristino si interrompe (es. manca la corrente) basta rilanciare lo stesso comando prima di avviare Wattly.
param(
  [Parameter(Mandatory = $true)][string]$Backup,
  [string]$Copia = '',
  [switch]$Elenco
)
$ErrorActionPreference = 'Stop'
$app = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
# Solo la versione installata ha Node nella propria cartella: i suoi dati stanno fuori dal programma
$nodeInterno = Join-Path $app 'node\node.exe'
$installata = Test-Path $nodeInterno
$data = if ($installata) { Join-Path $env:LOCALAPPDATA 'Wattly\data' } elseif ($env:APP_DATA_DIR) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($env:APP_DATA_DIR).TrimEnd('\', '/') } else { Join-Path $app 'data' }
$messiDaParte = "$(Split-Path -Leaf $data)_prima_del_ripristino_"
$nuovi = "${data}_ripristino_in_corso" # copia ancora da finire: non diventa mai data
$pronti = "${data}_ripristino_pronto"   # copia completa: prende questo nome solo alla fine
$node = if ($installata) { $nodeInterno } else { (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source }

# Regole del ripristino uguali a quelle della pagina: accessi, moduli e regole scritte nel database. Nella versione installata ci sono solo i file compilati
$regole = 'server\src', 'server\dist\server\src' | ForEach-Object { Join-Path $app "$_\services\system\restore-worker.mjs" } | Where-Object { Test-Path $_ } | Select-Object -First 1
function Test-Node {
  if (-not $node) { return $false }
  $ErrorActionPreference = 'Continue'
  try { & $node --no-warnings -e "require('node:sqlite')" 2>$null | Out-Null; return $LASTEXITCODE -eq 0 } catch { return $false }
}
# Prepara il database copiato in $nuovi, con la chiave che ne apre le password. Restituisce moduli spenti, chiave usata e se le password si leggono
function Set-Regole {
  $ErrorActionPreference = 'Continue' # con Stop, PowerShell 5.1 si ferma se Node scrive un avviso
  $esito = $null
  try { $esito = "$(& $node --no-warnings $regole script $nuovi $data (Join-Path $Backup 'chiave') 2>$null)" | ConvertFrom-Json } catch { }
  if (-not $esito) { throw 'il database copiato non si può preparare' }
  if ($esito.error) { throw $esito.error }
  $esito
}

# Controllo completo con il SQLite di Node, in sola lettura. Una copia in modalità WAL si apre come immutabile: altrimenti SQLite le
# creerebbe accanto i file -wal e -shm. I valori fuori dai vincoli (NULL value in...) non sono danni: il gestionale li apre comunque.
# Niente virgolette doppie nel codice: PowerShell 5.1 le perderebbe passandolo a Node.
$controllo = @'
let esito;
try {
  const { DatabaseSync } = require('node:sqlite');
  let p = process.argv[1];
  if (process.argv[2] === 'wal') p = 'file:' + (p.startsWith('\\\\') ? '//' : '///') + encodeURI(p.replaceAll('\\', '/')).replace(/[?#]/g, encodeURIComponent) + '?immutable=1';
  const db = new DatabaseSync(p, { readOnly: true });
  const danni = db.prepare('PRAGMA integrity_check(100000)').all().map((r) => r.integrity_check)
    .filter((m) => m !== 'ok' && !/^(\S+ value in|CHECK constraint failed in) /.test(m));
  const tabelle = db.prepare('SELECT name FROM sqlite_master').all().map((r) => r.name);
  const nostre = ['users', 'clients', 'contracts', 'suppliers', 'app_settings'].every((n) => tabelle.includes(n));
  esito = danni.length ? 'danneggiata' : nostre ? 'ok' : 'estranea';
} catch (e) {
  // Node senza SQLite, file occupato (5) o non apribile (14): non dice nulla sulla copia
  esito = !e.errcode || [5, 14].includes(e.errcode & 255) ? 'parziale' : 'danneggiata';
}
console.log('esito=' + esito);
'@
# Esito: ok, parziale (Node non utilizzabile: controllate solo intestazione e dimensione), danneggiata, estranea (non è di Wattly)
function Test-Copia([string]$file) {
  try {
    $f = [IO.File]::Open($file, 'Open', 'Read', 'ReadWrite')
    try { $b = New-Object byte[] 100; $n = $f.Read($b, 0, 100); $dimensione = $f.Length } finally { $f.Dispose() }
  } catch { return 'danneggiata' }
  if ($n -ne 100 -or [Text.Encoding]::ASCII.GetString($b, 0, 16) -cne "SQLite format 3`0") { return 'danneggiata' }
  # Dimensione prevista: byte per pagina (1 vuol dire 65536) per numero di pagine, che vale solo se i due contatori coincidono
  $pagina = [int]$b[16] * 256 + $b[17]; if ($pagina -eq 1) { $pagina = 65536 }
  $pagine = [long]$b[28] * 16777216 + [long]$b[29] * 65536 + [long]$b[30] * 256 + $b[31]
  if ([BitConverter]::ToInt32($b, 24) -eq [BitConverter]::ToInt32($b, 92) -and $dimensione -lt $pagina * $pagine) { return 'danneggiata' }
  # Con un -wal accanto una parte dei dati è lì: da sola la copia è più vecchia di quello che dice
  if ((Test-Path -LiteralPath "$file-wal") -and (Get-Item -LiteralPath "$file-wal" -Force).Length -gt 0) { return 'danneggiata' }
  if (-not $node) { return 'parziale' }
  $ErrorActionPreference = 'Continue' # con Stop, PowerShell 5.1 si ferma se Node scrive un avviso
  try { $r = & $node --no-warnings -e $controllo $file $(if ($b[18] -eq 2) { 'wal' } else { '-' }) 2>$null } catch { $r = '' }
  if ("$r" -match 'esito=(\w+)') { return $Matches[1] }
  return 'parziale'
}
$motivo = @{ danneggiata = 'danneggiata o incompleta'; estranea = 'non è un database di Wattly' }

# Stessa porta usata dal gestionale: 3000, o quella indicata con PORT. Durante un riavvio la porta è libera, ma chi tiene acceso il server
# c'è ancora: risponde sul canale che porta il nome della cartella dei dati (scripts/tieni-acceso.mjs)
function Stop-SeAcceso {
  $porta = if ($env:PORT -as [int]) { [int]$env:PORT } else { 3000 }
  $dove = if (Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue) { "porta $porta" }
  if (-not $dove) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $nome = -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($data.ToLowerInvariant())) | ForEach-Object { $_.ToString('x2') })
    $canale = New-Object IO.Pipes.NamedPipeClientStream '.', "wattly-$($nome.Substring(0, 24))", 'InOut'
    try { $canale.Connect(500); $dove = 'si sta avviando o riavviando' } catch { } finally { $canale.Dispose() } # nessuno risponde: è spento
  }
  if ($dove) { Write-Host "Wattly è in esecuzione ($dove): chiuderlo prima del ripristino." -ForegroundColor Red; exit 1 }
}

if (-not $Elenco) {
  Stop-SeAcceso
  # Ripristino precedente interrotto dopo aver spostato i dati: se la copia nuova è completa si finisce, altrimenti si rimettono i dati di prima
  if (-not (Test-Path $data) -and ((Test-Path $pronti) -or (Test-Path $nuovi))) {
    try {
      Write-Host 'Trovato un ripristino interrotto: la cartella dati manca.' -ForegroundColor Yellow
      if ((Test-Path $pronti) -and (Test-Copia (Join-Path $pronti 'wattly.db')) -in 'ok', 'parziale') {
        Rename-Item $pronti (Split-Path -Leaf $data)
        Write-Host 'La copia era completa: ripristino interrotto portato a termine. Ora si può avviare Wattly.' -ForegroundColor Green
        Write-Host 'Per ripristinare una copia diversa, rilanciare il comando.'
        exit 0
      }
      $prima = Get-ChildItem (Split-Path -Parent $data) -Directory -Filter "$messiDaParte*" | Sort-Object Name -Descending | Select-Object -First 1
      if ($prima) { Rename-Item $prima.FullName (Split-Path -Leaf $data); Write-Host "Rimessi al loro posto i dati di prima (erano in $($prima.Name))." -ForegroundColor Yellow }
    } catch {
      Write-Host "Recupero non riuscito: $($_.Exception.Message)" -ForegroundColor Red
      Write-Host 'Nessun dato è stato eliminato: rilanciare lo stesso comando prima di avviare Wattly.' -ForegroundColor Yellow
      exit 1
    }
  }
}

$slotRe = '^backup_(\d{2,3})_(\d{4}-\d{2}-\d{2}_\d{6})$'
# Dalla più recente. Con due uguali di numero (una era in uso mentre si rinumeravano) vale la data
$slots = @(Get-ChildItem $Backup -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match $slotRe -and (Test-Path (Join-Path $_.FullName 'wattly.db')) } | Sort-Object { [int]($_.Name -split '_')[1] }, @{ Expression = { ($_.Name -split '_', 3)[2] }; Descending = $true })
$dbDir = Join-Path $Backup 'db'
$legacyCopies = if (Test-Path $dbDir) { @(Get-ChildItem $dbDir -Filter 'wattly_*.db' | Sort-Object Name -Descending) } else { @() }
if (-not $slots -and -not (Test-Path $dbDir)) { Write-Host "Cartella non valida: mancano le cartelle backup_XX_... e $dbDir" -ForegroundColor Red; exit 1 }
if (-not $slots -and -not $legacyCopies) { Write-Host 'Nessuna copia del database nel backup' -ForegroundColor Red; exit 1 }
if ($Elenco) {
  $stati = $motivo + @{ ok = 'utilizzabile'; parziale = 'da verificare (solo controllo rapido)' }
  $rows = @()
  foreach ($s in $slots) {
    $dbPath = Join-Path $s.FullName 'wattly.db'
    $rows += [pscustomobject]@{ Name = $s.Name; Formato = 'v2'; MB = [math]::Round((Get-Item $dbPath).Length / 1MB, 1); Stato = $stati[(Test-Copia $dbPath)] }
  }
  foreach ($c in $legacyCopies) {
    $rows += [pscustomobject]@{ Name = $c.Name; Formato = 'v1'; MB = [math]::Round($c.Length / 1MB, 1); Stato = $stati[(Test-Copia $c.FullName)] }
  }
  $rows | Format-Table -AutoSize -Wrap
  exit 0
}
# Senza -Copia si preferisce lo slot Formato 2 più recente, altrimenti l'ultima copia automatica Formato 1
$automatiche = @($legacyCopies | Where-Object Name -match '^wattly_\d{4}-\d{2}-\d{2}_\d{6}\.db$')
$scelta = $null
$sceltaSlot = $null
$esito = ''
if ($Copia) {
  $slotMatch = $slots | Where-Object Name -eq $Copia | Select-Object -First 1
  if ($slotMatch) {
    $sceltaSlot = $slotMatch
    $scelta = Get-Item (Join-Path $slotMatch.FullName 'wattly.db')
    $esito = Test-Copia $scelta.FullName
  } else {
    $scelta = $legacyCopies | Where-Object Name -eq $Copia | Select-Object -First 1
    if ($scelta) { $esito = Test-Copia $scelta.FullName }
  }
  if ($motivo[$esito]) { Write-Host "La copia $Copia non è utilizzabile: $($motivo[$esito]). Indicarne un'altra (elenco con -Elenco)" -ForegroundColor Red; exit 1 }
} else {
  foreach ($s in $slots) {
    $dbItem = Get-Item (Join-Path $s.FullName 'wattly.db')
    $esito = Test-Copia $dbItem.FullName
    if (-not $motivo[$esito]) { $sceltaSlot = $s; $scelta = $dbItem; break }
    Write-Host "Copia $($s.Name) non utilizzabile ($($motivo[$esito])): si passa alla precedente" -ForegroundColor Yellow
  }
  if (-not $scelta) {
    foreach ($c in $automatiche) {
      $esito = Test-Copia $c.FullName
      if (-not $motivo[$esito]) { $scelta = $c; break }
      Write-Host "Copia $($c.Name) non utilizzabile ($($motivo[$esito])): si passa alla precedente" -ForegroundColor Yellow
    }
  }
  if (($slots -or $automatiche) -and -not $scelta) { Write-Host 'Nessuna copia automatica utilizzabile nel backup' -ForegroundColor Red; exit 1 }
}
if (-not $scelta -and -not $Copia) { Write-Host 'Nessuna copia automatica: indicare quale usare con -Copia (elenco con -Elenco)' -ForegroundColor Red; exit 1 }
if (-not $scelta) { Write-Host "Copia $Copia non trovata (usa -Elenco)" -ForegroundColor Red; exit 1 }

# Senza, nei dati ripristinati varrebbero ancora gli accessi del giorno della copia, e partirebbero moduli messi nella copia da altri
if (-not $regole) { Write-Host "Mancano dei file del programma in ${app}: reinstallare Wattly, poi rilanciare. Nessun dato è stato toccato." -ForegroundColor Red; exit 1 }
if (-not (Test-Node)) { Write-Host 'Per ripristinare serve Node.js 24 o successivo, lo stesso di Wattly: installarlo, poi rilanciare. Nessun dato è stato toccato.' -ForegroundColor Red; exit 1 }
if ($esito -eq 'parziale') { Write-Host 'Controllo completo della copia non possibile (copia occupata): controllate solo intestazione e dimensione.' -ForegroundColor Yellow }
$stamp = Get-Date -Format 'yyyy-MM-dd_HHmmss'
Write-Host "Ripristino da: $(if ($sceltaSlot) { $sceltaSlot.FullName } else { $scelta.FullName })"
$ok = Read-Host 'Confermi? La cartella dati attuale verrà rinominata (non cancellata). Scrivi SI'
if ($ok -ne 'SI') { Write-Host 'Annullato.'; exit 0 }
Stop-SeAcceso # acceso nel frattempo

# Si prepara tutto in una cartella accanto e la si scambia alla fine: un ripristino interrotto non lascia mai dati a metà in data
function Remove-Resti {
  if (Test-Path $nuovi) { Remove-Item $nuovi -Recurse -Force }
  # Prima perde il nome di copia completa: un'eliminazione interrotta non deve sembrare una copia pronta
  if (Test-Path $pronti) { Rename-Item $pronti (Split-Path -Leaf $nuovi); Remove-Item $nuovi -Recurse -Force }
}
$precedenti = Join-Path (Split-Path -Parent $data) "$messiDaParte$stamp"
$spostati = $false
try {
  Remove-Resti # di un ripristino interrotto
  New-Item -ItemType Directory $nuovi | Out-Null
  Copy-Item $scelta.FullName (Join-Path $nuovi 'wattly.db')
  if ($sceltaSlot) {
    $chiave = Join-Path $sceltaSlot.FullName '.secret.key'
    if (Test-Path $chiave) { Copy-Item $chiave (Join-Path $nuovi '.secret.key') }
    foreach ($n in 'uploads', 'modulistica', 'templates', 'portale', 'moduli', 'https') {
      $src = Join-Path $sceltaSlot.FullName $n
      if (Test-Path $src) { Copy-Item $src (Join-Path $nuovi $n) -Recurse; Write-Host "Ripristinati i file: $n" }
    }
  } else {
    $chiave = Join-Path $Backup 'chiave\.secret.key'
    if (Test-Path $chiave) { Copy-Item $chiave (Join-Path $nuovi '.secret.key') }
    foreach ($n in 'uploads', 'modulistica', 'templates', 'portale', 'moduli', 'https') {
      $src = Join-Path $Backup "file\$n"
      if (Test-Path $src) { Copy-Item $src (Join-Path $nuovi $n) -Recurse; Write-Host "Ripristinati i file: $n" }
    }
  }
  $preparata = Set-Regole
  $spenti = @($preparata.modulesOff)
  # Su disco davvero, non solo nella memoria di Windows: se manca la corrente una copia pronta deve essere intera
  foreach ($file in Get-ChildItem $nuovi -Recurse -File -Force) {
    try { $f = [IO.File]::Open($file.FullName, 'Open', 'Write', 'ReadWrite, Delete'); try { $f.Flush($true) } finally { $f.Dispose() } } catch [UnauthorizedAccessException] { } # file di sola lettura
  }
  Stop-SeAcceso # la copia può durare minuti: i resti si tolgono al prossimo ripristino
  Rename-Item $nuovi (Split-Path -Leaf $pronti)
  if (Test-Path $data) { Rename-Item $data (Split-Path -Leaf $precedenti); $spostati = $true; Write-Host "Dati attuali spostati in $messiDaParte$stamp" }
  Rename-Item $pronti (Split-Path -Leaf $data)
} catch {
  Write-Host "Ripristino non riuscito: $($_.Exception.Message)" -ForegroundColor Red
  if ($spostati) {
    try { Rename-Item $precedenti (Split-Path -Leaf $data) }
    catch { Write-Host "I dati di prima sono in $precedenti. Rilanciare lo stesso comando prima di avviare Wattly: finirà il ripristino" -ForegroundColor Red; exit 1 }
  }
  try { Remove-Resti } catch { } # si tolgono al prossimo ripristino
  Write-Host 'I dati attuali sono rimasti come prima.' -ForegroundColor Yellow
  exit 1
}
if ($spenti) {
  Write-Host "Moduli tornati spenti: $($spenti -join ', '). Non sono uguali a quelli accesi prima: riaccenderli in Impostazioni > Moduli solo se si sa da dove arrivano." -ForegroundColor Yellow
}
if ($preparata.key -eq 'attuale') { Write-Host 'Le password salvate si leggono con la chiave dei dati di prima, che è rimasta.' }
elseif ($preparata.key) { Write-Host "Le password salvate si leggono con la chiave $($preparata.key), non con .secret.key: usata quella." }
if ($preparata.passwords -eq 'unreadable') { Write-Host 'Le password salvate (portali e posta) non si leggono con nessuna delle chiavi trovate: riscriverle in Wattly.' -ForegroundColor Yellow }
Write-Host 'Chi era collegato deve entrare di nuovo.'
if (Test-Path (Join-Path $Backup 'privato')) { Write-Host "Le cartelle private si ricopiano a mano da: $(Join-Path $Backup 'privato')" }
$avvio = if ($installata) { 'dal menu Start' } else { 'con avvia_app.bat' }
if ($spostati) { Write-Host "Wattly elimina da solo $messiDaParte$stamp quando ha più di 7 giorni: se quei dati servono ancora, copiarli altrove." }
Write-Host "Ripristino completato. Avviare Wattly $avvio." -ForegroundColor Green
