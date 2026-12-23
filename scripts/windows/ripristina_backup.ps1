# Ripristino di Wattly da un backup completo (cartella creata dal backup automatico).
# Uso (PowerShell, dalla cartella del progetto, con Wattly CHIUSO):
#   .\scripts\windows\ripristina_backup.ps1 -Backup "D:\backup_wattly"                 -> usa la copia del database più recente
#   .\scripts\windows\ripristina_backup.ps1 -Backup "D:\backup_wattly" -Copia wattly_2027-01-10_130000.db
#   .\scripts\windows\ripristina_backup.ps1 -Backup "D:\backup_wattly" -Elenco         -> mostra le copie disponibili
# Versione installata (Setup.exe): lo script è in %LOCALAPPDATA%\Programs\Wattly\scripts\windows e ripristina %LOCALAPPDATA%\Wattly\data.
# La cartella dati attuale non viene cancellata: viene rinominata in data_prima_del_ripristino_<data>.
param(
  [Parameter(Mandatory = $true)][string]$Backup,
  [string]$Copia = '',
  [switch]$Elenco
)
$ErrorActionPreference = 'Stop'
$app = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$dbDir = Join-Path $Backup 'db'
if (-not (Test-Path $dbDir)) { Write-Host "Cartella non valida: manca $dbDir" -ForegroundColor Red; exit 1 }
$copie = Get-ChildItem $dbDir -Filter 'wattly_*.db' | Sort-Object Name -Descending
if ($Elenco) { $copie | Select-Object Name, @{ n = 'MB'; e = { [math]::Round($_.Length / 1MB, 1) } } | Format-Table -AutoSize; exit 0 }
if (-not $copie) { Write-Host 'Nessuna copia del database nel backup' -ForegroundColor Red; exit 1 }
# Senza -Copia si prende l'ultima copia automatica: i file .db messi a mano nella cartella si usano solo indicandoli
$automatiche = @($copie | Where-Object Name -match '^wattly_\d{4}-\d{2}-\d{2}_\d{6}\.db$')
# Una copia rimasta a metà non inizia come un database SQLite
function Test-Copia($file) {
  try {
    $f = [IO.File]::Open($file.FullName, 'Open', 'Read', 'ReadWrite')
    try { $b = New-Object byte[] 16; $n = $f.Read($b, 0, 16) } finally { $f.Dispose() }
    return $n -eq 16 -and [Text.Encoding]::ASCII.GetString($b) -ceq "SQLite format 3`0"
  } catch { return $false }
}
$scelta = $null
if ($Copia) {
  $scelta = $copie | Where-Object Name -eq $Copia
  if ($scelta -and -not (Test-Copia $scelta)) { Write-Host "La copia $Copia non è utilizzabile: non è un database leggibile. Indicarne un'altra (elenco con -Elenco)" -ForegroundColor Red; exit 1 }
} else {
  foreach ($c in $automatiche) {
    if (Test-Copia $c) { $scelta = $c; break }
    Write-Host "Copia $($c.Name) non utilizzabile (non è un database leggibile): si passa alla precedente" -ForegroundColor Yellow
  }
  if ($automatiche -and -not $scelta) { Write-Host 'Nessuna copia automatica utilizzabile nel backup' -ForegroundColor Red; exit 1 }
}
if (-not $scelta -and -not $Copia) { Write-Host 'Nessuna copia automatica: indicare quale usare con -Copia (elenco con -Elenco)' -ForegroundColor Red; exit 1 }
if (-not $scelta) { Write-Host "Copia $Copia non trovata (usa -Elenco)" -ForegroundColor Red; exit 1 }

if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) {
  Write-Host 'Wattly è in esecuzione (porta 3000): chiuderlo prima del ripristino.' -ForegroundColor Red; exit 1
}

# Solo la versione installata ha Node nella propria cartella: i suoi dati stanno fuori dal programma
$installata = Test-Path (Join-Path $app 'node\node.exe')
$data = if ($installata) { Join-Path $env:LOCALAPPDATA 'Wattly\data' } else { Join-Path $app 'data' }
$stamp = Get-Date -Format 'yyyy-MM-dd_HHmmss'
Write-Host "Ripristino da: $($scelta.FullName)"
$ok = Read-Host 'Confermi? La cartella dati attuale verrà rinominata (non cancellata). Scrivi SI'
if ($ok -ne 'SI') { Write-Host 'Annullato.'; exit 0 }

# Si prepara tutto in una cartella accanto e la si scambia alla fine: un ripristino interrotto non lascia mai dati a metà in data
$nuovi = "${data}_ripristino_in_corso"
$precedenti = Join-Path (Split-Path -Parent $data) "data_prima_del_ripristino_$stamp"
$spostati = $false
try {
  if (Test-Path $nuovi) { Remove-Item $nuovi -Recurse -Force } # rimasta da un ripristino interrotto
  New-Item -ItemType Directory $nuovi | Out-Null
  Copy-Item $scelta.FullName (Join-Path $nuovi 'wattly.db')
  $chiave = Join-Path $Backup 'chiave\.secret.key'
  if (Test-Path $chiave) { Copy-Item $chiave (Join-Path $nuovi '.secret.key') }
  foreach ($n in 'uploads', 'modulistica', 'templates', 'portale', 'https') {
    $src = Join-Path $Backup "file\$n"
    if (Test-Path $src) { Copy-Item $src (Join-Path $nuovi $n) -Recurse; Write-Host "Ripristinati i file: $n" }
  }
  if (Test-Path $data) { Rename-Item $data (Split-Path -Leaf $precedenti); $spostati = $true; Write-Host "Dati attuali spostati in data_prima_del_ripristino_$stamp" }
  Rename-Item $nuovi (Split-Path -Leaf $data)
} catch {
  Write-Host "Ripristino non riuscito: $($_.Exception.Message)" -ForegroundColor Red
  if ($spostati) {
    try { Rename-Item $precedenti (Split-Path -Leaf $data) }
    catch { Write-Host "Rimettere a mano i dati di prima: rinominare $precedenti in $(Split-Path -Leaf $data)" -ForegroundColor Red; exit 1 }
  }
  Remove-Item $nuovi -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host 'I dati attuali sono rimasti come prima.' -ForegroundColor Yellow
  exit 1
}
if (Test-Path (Join-Path $Backup 'privato')) { Write-Host "Le cartelle private si ricopiano a mano da: $(Join-Path $Backup 'privato')" }
$avvio = if ($installata) { 'dal menu Start' } else { 'con avvia_app.bat' }
Write-Host "Ripristino completato. Avviare Wattly $avvio." -ForegroundColor Green
