# Prova dell'aggiornamento sul runner GitHub (PowerShell 7), senza il Node del runner: versione pubblica precedente con dati inventati,
# installatore nuovo sopra a gestionale acceso, stessi dati dopo, disinstallazione con i dati ancora presenti.
# Fino alla 1.4.0 i collegamenti aprono una finestra nera e il browser; dopo l'aggiornamento gli stessi aprono Wattly.exe.
# Non si esegue su un PC: installa e disinstalla davvero.  Uso:  installer/prova_aggiornamento.ps1 -Previous <file> -Setup <file>
param([Parameter(Mandatory = $true)][string]$Previous, [Parameter(Mandatory = $true)][string]$Setup)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Prova prevista solo sui runner GitHub.' }
. (Join-Path $PSScriptRoot 'prova_comune.ps1')

# Tabelle in cui il numero di righe può cambiare: accessi (sessions), registro delle operazioni (audit_log), aggiornamenti
# del database (db_version) e impostazioni, dove il backup automatico scrive il suo esito (app_settings).
# Se una versione nuova aggiunge o toglie righe altrove di proposito, la tabella va aggiunta qui.
# portals: dalla 1.4.0 il portale vuoto creato dalle versioni precedenti, se mai usato, si toglie (versione 14 del database).
$mayChange = 'sessions', 'audit_log', 'db_version', 'app_settings', 'portals'

function Get-SetupVersion([string]$file) {
  if ((Split-Path $file -Leaf) -notmatch '^Wattly-(\d+\.\d+\.\d+)-Setup\.exe$') { throw "Nome dell'installatore non previsto: $file" }
  $Matches[1]
}
function Get-InstalledVersion { (Get-Content "$app\server\package.json" -Raw | ConvertFrom-Json).version }
function Get-UninstallEntries { @(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object { $_.DisplayName -like 'Wattly*' }) }

# Versione, integrità e righe di ogni tabella, a gestionale spento e su una copia: leggere l'originale lascerebbe file -wal tra i dati
function Read-Database([string]$node, [string]$db) {
  if (Test-Path "$db-wal") { throw "ERR  database con operazioni in sospeso: $db" }
  $copy = "$env:RUNNER_TEMP\wattly_letto.db"
  Copy-Item -LiteralPath $db $copy -Force
  $js = @'
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite^_%' ESCAPE '^' ORDER BY name").all().map((t) => t.name);
console.log(JSON.stringify({
  version: db.prepare('SELECT MAX(version) AS v FROM db_version').get().v,
  integrity: db.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check).join('; '),
  tables: names.map((name) => ({ name, rows: db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get().n }))
}));
db.close();
'@
  $out = $js | & $node --no-warnings - $copy
  if ($LASTEXITCODE -ne 0) { throw 'ERR  database non letto' }
  $out | ConvertFrom-Json
}
# Tabelle di prima che mancano o hanno un altro numero di righe
function Get-RowChanges($before, $after) {
  foreach ($t in $before.tables | Where-Object { $_.name -notin $mayChange }) {
    $now = $after.tables | Where-Object { $_.name -eq $t.name }
    if (-not $now) { "$($t.name): tabella mancante" } elseif ($now.rows -ne $t.rows) { "$($t.name): $($t.rows) -> $($now.rows)" }
  }
}
# Versione più alta del database prevista dal programma
function Get-CodeDbVersion([string]$file) {
  $n = [regex]::Matches((Get-Content $file -Raw), '\bversion:\s*(\d+)') | ForEach-Object { [int]$_.Groups[1].Value }
  if (-not $n) { throw "ERR  nessuna versione del database in $file" }
  ($n | Measure-Object -Maximum).Maximum
}

function Add-Record([string]$url, $body, [string]$label) {
  $r = Invoke-Api POST $url $body
  Check ($script:status -eq 201) $label
  $r
}
# Un privato e un'azienda con fornitura e pratica: tutto inventato, tranne CAP, comune e provincia: una versione pubblicata rifiuta quelli che non esistono
function Add-TrialData {
  $private = (Add-Record '/api/clients' @{ clientType = 'PRIVATE'; cognome = 'PROVA'; nome = 'AGGIORNAMENTO'; email = 'privato@example.com'; notes = 'Dati inventati' } 'cliente privato inventato creato').client
  $company = (Add-Record '/api/clients' @{ clientType = 'BUSINESS'; ragioneSociale = 'AZIENDA DI PROVA'; emailAmm = 'azienda@example.com' } 'azienda inventata creata').client
  $supply = (Add-Record '/api/supply-points' @{ clientId = $company.id; commodity = 'LUCE'; via = 'VIA INVENTATA'; civico = '1'; cap = '46100'; comune = 'MANTOVA'; provincia = 'MN'; indirizzoUgualePrincipale = $false; consumoAnnuo = '2700' } 'fornitura inventata creata').supplyPoint
  Add-Record '/api/contracts' @{ clientId = $company.id; supplyPointId = $supply.id; supplierName = 'FORNITORE DI PROVA'; commodity = 'LUCE'; offerName = 'OFFERTA DI PROVA'; signDate = '2026-01-10'; activationDate = '2026-02-01'; durationMonths = 12 } 'pratica inventata creata' | Out-Null
  $private.id, $company.id
}
function Read-Cards([int[]]$ids) { foreach ($id in $ids) { Invoke-Api GET "/api/clients/$id" } }
# Differenze volute tra le versioni, e solo queste: email e note passano in maiuscolo (1.6.0); legacyFileRef, mai usato, non c'è più e
# una pratica senza mandato lo dice (versione 32 del database)
function Test-Intended([string]$name, $old, $now) {
  if ($name -in 'email', 'emailAmm', 'notes') { return $null -ne $old -and $now -ceq "$old".ToUpperInvariant() }
  if ($name -eq 'legacyFileRef') { return $null -eq $old }
  $name -eq 'mandateChannel' -and $old -ceq 'Portale mandante' -and $now -ceq 'Senza mandato'
}
# Campi delle schede di prima che ora mancano o hanno un altro valore (quelli aggiunti dalla versione nuova non contano)
function Get-CardChanges($before, $after) {
  for ($i = 0; $i -lt $before.Count; $i++) {
    foreach ($part in 'client', 'supplyPoints', 'contracts', 'timeline', 'media') {
      foreach ($old in $before[$i].$part) {
        $now = $after[$i].$part | Where-Object { $_.id -eq $old.id }
        foreach ($f in $old.PSObject.Properties) {
          if ($now -and (Test-Intended $f.Name $f.Value $now.($f.Name))) { continue }
          if (-not $now -or $f.Name -notin $now.PSObject.Properties.Name -or (ConvertTo-Json -InputObject $f.Value -Compress) -cne (ConvertTo-Json -InputObject $now.($f.Name) -Compress)) { "$part $($old.id): $($f.Name)" }
        }
      }
    }
  }
}

$oldVersion = Get-SetupVersion $Previous
$newVersion = Get-SetupVersion $Setup
Check ([version]$oldVersion -lt [version]$newVersion) "aggiornamento da $oldVersion a $newVersion"
Disable-RunnerNode
Disable-SignInStartup
Check (-not (Test-Path $root)) 'nessun dato di Wattly prima della prova'

Write-Host "--- Versione $oldVersion con dati inventati"
Install-Wattly $Previous "installazione silenziosa della $oldVersion"
Check ((Get-InstalledVersion) -eq $oldVersion) "programma $oldVersion"
Start-FromLink "$menu\Wattly.lnk"
$password = New-Password
Set-FirstPassword $password
Set-AgencyName
$ids = Add-TrialData
$png = New-Document
$fileId = Send-Document $ids[1] $png
Check (Test-Document $fileId $png) 'allegato scaricato uguale'
$cardsBefore = @(Read-Cards $ids)
Check ($cardsBefore.Count -eq 2 -and $cardsBefore[1].supplyPoints.Count -eq 1 -and $cardsBefore[1].contracts.Count -eq 1 -and $cardsBefore[1].media.Count -eq 1) "schede lette dalla $oldVersion"
Wait-Templates
Stop-FromLink
$dbBefore = Read-Database "$app\node\node.exe" "$data\wattly.db"
Check ($dbBefore.integrity -eq 'ok') "database della ${oldVersion}: versione $($dbBefore.version), integro"
Write-Host "     righe: $(($dbBefore.tables | ForEach-Object { "$($_.name) $($_.rows)" }) -join ', ')"

Write-Host "--- Versione $newVersion sopra, a gestionale acceso"
Start-FromLink "$menu\Wattly.lnk"
$closed = Get-CloseCount
Install-Wattly $Setup "installazione della $newVersion sopra la $oldVersion"
Check (Test-Stopped) 'gestionale chiuso prima di aggiornare'
Check ((Get-CloseCount) -eq $closed + 1) "chiusura ordinata chiesta dall'installatore"
Check (-not (Test-Path "$data\wattly.db-wal")) 'database chiuso senza operazioni in sospeso'
$entries = Get-UninstallEntries
Check ($entries.Count -eq 1 -and $entries[0].DisplayVersion -eq $newVersion) "una sola voce tra i programmi installati, versione $newVersion"
Check ((Get-InstalledVersion) -eq $newVersion) "programma $newVersion"
& "$app\node\node.exe" $checker $app
Check ($LASTEXITCODE -eq 0) 'contenuto del programma aggiornato'
Test-Shortcuts

Write-Host '--- Stessi dati dopo l''aggiornamento'
Start-FromLink "$menu\Wattly.lnk"
Check (Test-Login $password) 'accesso con la stessa password'
$cardsAfter = @(Read-Cards $ids)
$changes = @(Get-CardChanges $cardsBefore $cardsAfter)
Check ($changes.Count -eq 0) "clienti, fornitura, pratica e cronologia uguali $($changes -join ', ')"
Check (Test-Document $fileId $png) "allegato uguale dopo l'aggiornamento"
Stop-FromLink
$dbAfter = Read-Database "$app\node\node.exe" "$data\wattly.db"
Check ($dbAfter.integrity -eq 'ok') 'database integro'
$expected = Get-CodeDbVersion "$app\server\dist\server\src\db\versions.js"
Check ($dbAfter.version -eq $expected -and $dbAfter.version -ge $dbBefore.version) "database alla versione $($dbAfter.version) (prima $($dbBefore.version), prevista $expected)"
$changes = @(Get-RowChanges $dbBefore $dbAfter)
Check ($changes.Count -eq 0) "righe delle tabelle invariate $($changes -join ', ')"

Write-Host '--- Disinstallazione'
$before = @(Get-DataHashes)
Uninstall-Wattly "disinstallazione dopo l'aggiornamento"
Check ((Get-UninstallEntries).Count -eq 0) 'nessuna voce rimasta tra i programmi installati'
Check ((Test-Path "$data\wattly.db") -and -not (Compare-Object $before @(Get-DataHashes))) "dati ancora presenti e uguali ($($before.Count) file)"
Write-Host "PROVA DELL'AGGIORNAMENTO: TUTTO OK"
