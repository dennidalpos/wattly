# Prova dell'installatore sul runner GitHub (PowerShell 7), senza il Node del runner: installazione silenziosa, avvio dal collegamento,
# dati inventati, copia e ripristino, reinstallazione sopra a gestionale acceso, disinstallazione con i dati ancora presenti.
# Non si esegue su un PC: installa e disinstalla davvero.  Uso:  installer/prova_installatore.ps1 -Setup <file>
param([Parameter(Mandatory = $true)][string]$Setup)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Prova prevista solo sui runner GitHub.' }

. (Join-Path $PSScriptRoot 'prova_comune.ps1')

function Get-ClientNames { (Invoke-Api GET '/api/clients').clients.displayName }

Disable-RunnerNode
Disable-SignInStartup
Check (-not (Test-Path $root)) 'nessun dato di Wattly prima della prova'

Write-Host '--- Installazione'
Install-Wattly $Setup 'installazione silenziosa'
Check (Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{E47C1A52-6D0B-4C39-9E0F-5B7C3F2D8A61}_is1') "installato per il solo utente"
foreach ($l in "$menu\Wattly.lnk", "$menu\Chiudi Wattly.lnk", "$([Environment]::GetFolderPath('Desktop'))\Wattly.lnk", $startup) { Check (Test-Path $l) "collegamento $l" }
& "$app\node\node.exe" $checker $app
Check ($LASTEXITCODE -eq 0) 'contenuto del programma installato'

Write-Host '--- Primo avvio e dati inventati'
Start-FromLink "$menu\Wattly.lnk"
Wait-Until { @(Get-CimInstance Win32_Process | Where-Object { $_.Name -notin 'node.exe', 'cmd.exe', 'pwsh.exe' -and $_.CommandLine -like '*localhost:3000*' }).Count -gt 0 } 60 'browser aperto sul gestionale'
Check ((Invoke-WebRequest $base -UserAgent $ua).Content -like '*id="root"*') 'pagina servita'
$password = New-Password
Set-FirstPassword $password
$client = (Invoke-Api POST '/api/clients' @{ clientType = 'PRIVATE'; displayName = 'PROVA INSTALLATORE' }).client
Check ($status -in 200, 201 -and $client.id) 'cliente inventato creato'
$png = New-Document
$fileId = Send-Document $client.id $png
Check ((Test-Path "$data\wattly.db") -and -not (Test-Path "$app\data")) "dati in $data, non nel programma"
Wait-Templates

Write-Host '--- Copia di sicurezza e ripristino'
$b = Invoke-Api POST '/api/io/backup/run'
Check ($b.ok -and (Test-Path "$root\data_backup\db\wattly_*.db")) 'copia accanto ai dati, fuori dal programma'
Invoke-Api POST '/api/clients' @{ clientType = 'PRIVATE'; displayName = 'DOPO LA COPIA' } | Out-Null
Check ('DOPO LA COPIA' -in @(Get-ClientNames)) 'secondo cliente creato dopo la copia'
Stop-FromLink
Check ((Get-CloseCount) -gt 0) 'chiusura ordinata scritta nel registro'
'SI' | powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$app\scripts\windows\ripristina_backup.ps1" -Backup "$root\data_backup"
Check ($LASTEXITCODE -eq 0 -and (Test-Path "$root\data_prima_del_ripristino_*")) 'ripristino eseguito, dati precedenti conservati'
Start-FromLink $startup
Check (Test-Login $password) 'accesso dopo il ripristino'
$names = @(Get-ClientNames)
Check ('PROVA INSTALLATORE' -in $names -and 'DOPO LA COPIA' -notin $names) 'tornati i dati della copia'

Write-Host '--- Reinstallazione sopra, a gestionale acceso'
$closed = Get-CloseCount
Install-Wattly $Setup 'reinstallazione sopra'
Check (Test-Stopped) 'gestionale chiuso prima di aggiornare'
Check ((Get-CloseCount) -eq $closed + 1) 'chiusura ordinata chiesta dall''installatore'
Check (-not (Test-Path "$data\wattly.db-wal")) 'database chiuso senza operazioni in sospeso'
Start-FromLink "$menu\Wattly.lnk"
Check ((Test-Login $password) -and 'PROVA INSTALLATORE' -in @(Get-ClientNames)) 'dati presenti dopo la reinstallazione'
Check (Test-Document $fileId $png) 'allegato uguale dopo la reinstallazione'

Write-Host '--- Disinstallazione'
Uninstall-Wattly 'disinstallazione a gestionale acceso'
Check (Test-Stopped) 'gestionale chiuso'
Check (-not (Test-Path $menu) -and -not (Test-Path $startup)) 'collegamenti tolti'
Check ((Test-Path "$data\wattly.db") -and (Test-Path "$data\uploads\*")) 'dati ancora presenti'

Write-Host '--- I dati rimasti si usano ancora; seconda disinstallazione a gestionale spento'
Install-Wattly $Setup 'nuova installazione sui dati rimasti'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$app\scripts\windows\crea_certificato_https.ps1"
Check ($LASTEXITCODE -eq 0 -and (Test-Path "$data\https\certificato.pfx")) 'certificato HTTPS creato tra i dati'
Remove-Item "$data\https" -Recurse
Start-FromLink "$menu\Wattly.lnk"
Check ((Test-Login $password) -and 'PROVA INSTALLATORE' -in @(Get-ClientNames)) 'dati ritrovati'
Stop-FromLink
$before = @(Get-DataHashes)
Uninstall-Wattly 'disinstallazione a gestionale spento'
Check (-not (Compare-Object $before @(Get-DataHashes))) "nessun file dei dati cambiato ($($before.Count) file)"
Write-Host "PROVA DELL'INSTALLATORE: TUTTO OK"
