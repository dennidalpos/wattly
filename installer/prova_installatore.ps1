# Prova dell'installatore sul runner GitHub (PowerShell 7), senza il Node del runner: installazione silenziosa, avvio dal collegamento,
# dati inventati, copia e ripristino, reinstallazione sopra a gestionale acceso, disinstallazione con i dati ancora presenti.
# Non si esegue su un PC: installa e disinstalla davvero.  Uso:  installer/prova_installatore.ps1 -Setup <file>
param([Parameter(Mandatory = $true)][string]$Setup)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Prova prevista solo sui runner GitHub.' }

$app = "$env:LOCALAPPDATA\Programs\Wattly"
$root = "$env:LOCALAPPDATA\Wattly"
$data = "$root\data"
$menu = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Wattly"
$startup = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup\Wattly.lnk"
$base = 'http://127.0.0.1:3000' # non localhost: Windows prova prima IPv6 e perde 2 secondi a richiesta
$checker = Join-Path $PSScriptRoot 'controlla_pacchetto.mjs'
$ua = 'ProvaInstallatore/1.0'

function Check([bool]$ok, [string]$label) {
  if (-not $ok) { throw "ERR  $label" }
  Write-Host "OK   $label"
}
function Get-Server { Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*avvia_installato.mjs*' } }
function Test-Stopped { @(Get-Server).Count -eq 0 }
function Wait-Until([scriptblock]$condition, [int]$seconds, [string]$label) {
  $limit = (Get-Date).AddSeconds($seconds)
  while (-not (& $condition)) {
    if ((Get-Date) -gt $limit) { throw "ERR  $label (tempo scaduto)" }
    Start-Sleep -Milliseconds 500
  }
  Write-Host "OK   $label"
}
function Install-Wattly([string]$label) {
  $p = Start-Process $Setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/LANG=it', '/TASKS=desktopicon,autostart', "/LOG=$env:RUNNER_TEMP\setup.log" -PassThru
  if (-not $p.WaitForExit(300000)) { throw "ERR  $label (tempo scaduto)" }
  if ($p.ExitCode -ne 0) { Get-Content "$env:RUNNER_TEMP\setup.log" -Tail 40 | Out-Host }
  Check ($p.ExitCode -eq 0) $label
}
function Uninstall-Wattly([string]$label) {
  $p = Start-Process "$app\unins000.exe" -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -PassThru
  if (-not $p.WaitForExit(300000)) { throw "ERR  $label (tempo scaduto)" }
  Wait-Until { -not (Test-Path $app) } 60 $label
}
function Start-FromLink([string]$link) {
  Start-Process $link
  Wait-Until { try { (Invoke-RestMethod "$base/api/health" -TimeoutSec 2).ok } catch { $false } } 90 "risponde dopo l'avvio da $link"
  $s = @(Get-Server)
  Check ($s.Count -eq 1 -and $s[0].ExecutablePath -eq "$app\node\node.exe") 'usa il Node incluso nel programma'
}
function Invoke-Api([string]$method, [string]$url, $body) {
  $a = @{ Method = $method; Uri = "$base$url"; WebSession = $script:web; UserAgent = $ua; SkipHttpErrorCheck = $true; StatusCodeVariable = 'code' }
  if ($null -ne $body) { $a.Body = ($body | ConvertTo-Json -Depth 5); $a.ContentType = 'application/json' }
  $r = Invoke-RestMethod @a
  $script:status = $code
  $r
}
function Test-Login([string]$password) {
  $script:web = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
  Invoke-Api POST '/api/auth/login' @{ login = 'admin'; password = $password } | Out-Null
  $script:status -eq 200
}
function Get-ClientNames { (Invoke-Api GET '/api/clients').clients.displayName }
function Get-DataHashes { Get-ChildItem $root -Recurse -File -Force | Sort-Object FullName | ForEach-Object { "$($_.FullName) $((Get-FileHash -LiteralPath $_.FullName).Hash)" } }

# Il Node del runner non deve servire: fuori dal PATH e rinominato
$env:PATH = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\Wbem;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
if (Test-Path "$env:ProgramFiles\nodejs") { Rename-Item "$env:ProgramFiles\nodejs" 'nodejs_non_usato' }
Check (-not (Get-Command node -ErrorAction SilentlyContinue)) 'nessun Node nel PATH'
Check (-not (Test-Path $root)) 'nessun dato di Wattly prima della prova'

Write-Host '--- Installazione'
Install-Wattly 'installazione silenziosa'
Check (Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{E47C1A52-6D0B-4C39-9E0F-5B7C3F2D8A61}_is1') "installato per il solo utente"
foreach ($l in "$menu\Wattly.lnk", "$menu\Chiudi Wattly.lnk", "$([Environment]::GetFolderPath('Desktop'))\Wattly.lnk", $startup) { Check (Test-Path $l) "collegamento $l" }
& "$app\node\node.exe" $checker $app
Check ($LASTEXITCODE -eq 0) 'contenuto del programma installato'

Write-Host '--- Primo avvio e dati inventati'
Start-FromLink "$menu\Wattly.lnk"
Wait-Until { @(Get-CimInstance Win32_Process | Where-Object { $_.Name -notin 'node.exe', 'cmd.exe', 'pwsh.exe' -and $_.CommandLine -like '*localhost:3000*' }).Count -gt 0 } 60 'browser aperto sul gestionale'
Check ((Invoke-WebRequest $base -UserAgent $ua).Content -like '*id="root"*') 'pagina servita'
$password = "Prova-$([guid]::NewGuid().ToString('N'))-A1"
Write-Host "::add-mask::$password"
Check (Test-Login 'admin') 'accesso con la password iniziale'
Invoke-Api GET '/api/clients' | Out-Null
Check ($status -eq 403) 'con la password iniziale il resto è bloccato'
Invoke-Api POST '/api/auth/change-password' @{ currentPassword = 'admin'; newPassword = $password } | Out-Null
Check ($status -eq 200) 'password iniziale cambiata'
Check (Test-Login $password) 'accesso con la password nuova'
$client = (Invoke-Api POST '/api/clients' @{ clientType = 'PRIVATE'; displayName = 'PROVA INSTALLATORE' }).client
Check ($status -in 200, 201 -and $client.id) 'cliente inventato creato'
$png = "$env:RUNNER_TEMP\documento_prova.png"
[IO.File]::WriteAllBytes($png, [Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='))
$up = Invoke-RestMethod "$base/api/media/upload" -Method Post -WebSession $web -UserAgent $ua -Form @{ clientId = "$($client.id)"; files = Get-Item $png }
$fileId = $up.files[0].id
Check ([bool]$fileId) 'allegato inventato caricato'
Check ((Test-Path "$data\wattly.db") -and -not (Test-Path "$app\data")) "dati in $data, non nel programma"
Wait-Until { @(Get-ChildItem "$data\templates" -Filter 'modulo-*-v3.pdf').Count -eq 2 } 90 'modelli PDF creati'

Write-Host '--- Copia di sicurezza e ripristino'
$b = Invoke-Api POST '/api/io/backup/run'
Check ($b.ok -and (Test-Path "$root\data_backup\db\wattly_*.db")) 'copia accanto ai dati, fuori dal programma'
Invoke-Api POST '/api/clients' @{ clientType = 'PRIVATE'; displayName = 'DOPO LA COPIA' } | Out-Null
Check ('DOPO LA COPIA' -in @(Get-ClientNames)) 'secondo cliente creato dopo la copia'
Start-Process "$menu\Chiudi Wattly.lnk"
Wait-Until { Test-Stopped } 90 'chiuso dal collegamento Chiudi Wattly'
$log = (Get-Content "$data\logs\*.log" -Raw) -join "`n"
Check ($log.Contains('[Wattly] Chiuso')) 'chiusura ordinata scritta nel registro'
'SI' | powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$app\scripts\windows\ripristina_backup.ps1" -Backup "$root\data_backup"
Check ($LASTEXITCODE -eq 0 -and (Test-Path "$root\data_prima_del_ripristino_*")) 'ripristino eseguito, dati precedenti conservati'
Start-FromLink $startup
Check (Test-Login $password) 'accesso dopo il ripristino'
$names = @(Get-ClientNames)
Check ('PROVA INSTALLATORE' -in $names -and 'DOPO LA COPIA' -notin $names) 'tornati i dati della copia'

Write-Host '--- Reinstallazione sopra, a gestionale acceso'
Install-Wattly 'reinstallazione sopra'
Check (Test-Stopped) 'gestionale chiuso prima di aggiornare'
$log = (Get-Content "$data\logs\*.log" -Raw) -join "`n"
Check ($log.Contains('[Wattly] Chiuso')) 'chiusura ordinata chiesta dall''installatore'
Check (-not (Test-Path "$data\wattly.db-wal")) 'database chiuso senza operazioni in sospeso'
Start-FromLink "$menu\Wattly.lnk"
Check ((Test-Login $password) -and 'PROVA INSTALLATORE' -in @(Get-ClientNames)) 'dati presenti dopo la reinstallazione'
$copy = "$env:RUNNER_TEMP\scaricato.png"
Invoke-WebRequest "$base/api/media/$fileId/download" -WebSession $web -UserAgent $ua -OutFile $copy
Check ((Get-FileHash $copy).Hash -eq (Get-FileHash $png).Hash) 'allegato uguale dopo la reinstallazione'

Write-Host '--- Disinstallazione'
Uninstall-Wattly 'disinstallazione a gestionale acceso'
Check (Test-Stopped) 'gestionale chiuso'
Check (-not (Test-Path $menu) -and -not (Test-Path $startup)) 'collegamenti tolti'
Check ((Test-Path "$data\wattly.db") -and (Test-Path "$data\uploads\*")) 'dati ancora presenti'

Write-Host '--- I dati rimasti si usano ancora; seconda disinstallazione a gestionale spento'
Install-Wattly 'nuova installazione sui dati rimasti'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$app\scripts\windows\crea_certificato_https.ps1"
Check ($LASTEXITCODE -eq 0 -and (Test-Path "$data\https\certificato.pfx")) 'certificato HTTPS creato tra i dati'
Remove-Item "$data\https" -Recurse
Start-FromLink "$menu\Wattly.lnk"
Check ((Test-Login $password) -and 'PROVA INSTALLATORE' -in @(Get-ClientNames)) 'dati ritrovati'
Start-Process "$menu\Chiudi Wattly.lnk"
Wait-Until { Test-Stopped } 90 'gestionale chiuso'
$before = @(Get-DataHashes)
Uninstall-Wattly 'disinstallazione a gestionale spento'
Check (-not (Compare-Object $before @(Get-DataHashes))) "nessun file dei dati cambiato ($($before.Count) file)"
Write-Host "PROVA DELL'INSTALLATORE: TUTTO OK"
