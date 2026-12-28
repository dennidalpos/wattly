# Funzioni comuni a prova_installatore.ps1 e prova_aggiornamento.ps1, che le caricano dopo aver controllato di essere su un runner GitHub.
# Da solo questo file non fa nulla.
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
# Chi ha avviato i processi di Wattly: serve a capire un'attesa scaduta
function Show-Processes {
  $all = @(Get-CimInstance Win32_Process)
  $all | Where-Object Name -eq 'node.exe' | ForEach-Object {
    $id = $_.ParentProcessId
    $parent = ($all | Where-Object ProcessId -eq $id).Name ?? 'già uscito'
    Write-Host "     node $($_.ProcessId) dalle $($_.CreationDate.ToUniversalTime().ToString('HH:mm:ss.fff')) UTC, avviato da $id ($parent): $($_.CommandLine)"
  }
}
function Wait-Until([scriptblock]$condition, [int]$seconds, [string]$label) {
  $limit = (Get-Date).AddSeconds($seconds)
  while (-not (& $condition)) {
    if ((Get-Date) -gt $limit) { Show-Processes; throw "ERR  $label (tempo scaduto)" }
    Start-Sleep -Milliseconds 500
  }
  Write-Host "OK   $label"
}
# Il Node del runner non deve servire: fuori dal PATH e rinominato
function Disable-RunnerNode {
  $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\Wbem;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
  if (Test-Path "$env:ProgramFiles\nodejs") { Rename-Item "$env:ProgramFiles\nodejs" 'nodejs_non_usato' }
  Check (-not (Get-Command node -ErrorAction SilentlyContinue)) 'nessun Node nel PATH'
}
# Il runner prova il programma poco dopo l'accesso a Windows: il desktop (explorer) apre in ritardo i collegamenti di Esecuzione automatica
# e può riaccendere Wattly appena chiuso dalla prova. Qui il desktop si ferma e non riparte; i collegamenti si aprono lo stesso.
function Disable-SignInStartup {
  Set-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' AutoRestartShell 0 -Type DWord
  $desktop = @(Get-Process explorer -ErrorAction SilentlyContinue)
  Write-Host "     desktop acceso: $($desktop.Count) (dalle $($desktop.StartTime -join ', '))"
  $desktop | Stop-Process -Force
  Wait-Until { -not (Get-Process explorer -ErrorAction SilentlyContinue) } 15 "desktop fermo: l'avvio automatico non interferisce"
}

function Install-Wattly([string]$file, [string]$label) {
  $p = Start-Process $file -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/LANG=it', '/TASKS=desktopicon,autostart', "/LOG=$env:RUNNER_TEMP\setup.log" -PassThru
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
function Stop-FromLink {
  Start-Process "$menu\Chiudi Wattly.lnk"
  Wait-Until { Test-Stopped } 90 'chiuso dal collegamento Chiudi Wattly'
}
# Chiusure ordinate scritte finora nel registro del server
function Get-CloseCount { [regex]::Matches((Get-Content "$data\logs\*.log" -Raw) -join "`n", '\[Wattly\] Chiuso').Count }
function Wait-Templates { Wait-Until { @(Get-ChildItem "$data\templates" -Filter 'modulo-*-v3.pdf').Count -eq 2 } 90 'modelli PDF creati' }
function Get-DataHashes { Get-ChildItem $root -Recurse -File -Force | Sort-Object FullName | ForEach-Object { "$($_.FullName) $((Get-FileHash -LiteralPath $_.FullName).Hash)" } }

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
# Password a caso, nascosta nel registro del workflow
function New-Password {
  $p = "Prova-$([guid]::NewGuid().ToString('N'))-A1"
  Write-Host "::add-mask::$p"
  $p
}
# Dalla 1.4.0 la password dell'amministratore si sceglie al primo avvio; le versioni di prima, provate nell'aggiornamento, partono da admin / admin
function Set-FirstPassword([string]$password) {
  $script:web = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
  if ((Invoke-Api GET '/api/auth/public-info').setup) {
    Check (-not (Test-Login 'admin')) 'nessuna password iniziale conosciuta'
    $choice = @{ password = $password; confirm = $password }
    Invoke-Api POST '/api/auth/setup' $choice | Out-Null
    Check ($script:status -eq 200) "password dell'amministratore scelta"
    Invoke-Api POST '/api/auth/setup' $choice | Out-Null
    Check ($script:status -eq 404) 'la prima password si sceglie una volta sola'
    Check (Test-Login $password) 'accesso con la password scelta'
    return
  }
  Check (Test-Login 'admin') 'accesso con la password iniziale'
  Invoke-Api GET '/api/clients' | Out-Null
  Check ($script:status -eq 403) 'con la password iniziale il resto è bloccato'
  Invoke-Api POST '/api/auth/change-password' @{ currentPassword = 'admin'; newPassword = $password } | Out-Null
  Check ($script:status -eq 200) 'password iniziale cambiata'
  Check (Test-Login $password) 'accesso con la password nuova'
}
# Immagine di un punto: allegato inventato
function New-Document {
  $file = "$env:RUNNER_TEMP\documento_prova.png"
  [IO.File]::WriteAllBytes($file, [Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='))
  $file
}
# `clientId` prima del file, come lo vuole il server: una tabella senza [ordered] li manda in ordine casuale
function Send-Document([int]$clientId, [string]$file) {
  $up = Invoke-RestMethod "$base/api/media/upload" -Method Post -WebSession $script:web -UserAgent $ua -Form ([ordered]@{ clientId = "$clientId"; files = Get-Item $file })
  Check ([bool]$up.files[0].id) 'allegato inventato caricato'
  $up.files[0].id
}
# Vero se l'allegato scaricato dal gestionale è uguale al file di partenza
function Test-Document([int]$id, [string]$file) {
  $copy = "$env:RUNNER_TEMP\scaricato.png"
  Invoke-WebRequest "$base/api/media/$id/download" -WebSession $script:web -UserAgent $ua -OutFile $copy
  (Get-FileHash $copy).Hash -eq (Get-FileHash $file).Hash
}
