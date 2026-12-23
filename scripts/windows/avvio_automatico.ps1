# Avvio automatico di Wattly all'accesso a Windows (5D.9).
# Crea (o rimuove) un'attività dell'Utilità di pianificazione per l'utente corrente che, all'accesso,
# avvia il server in una finestra ridotta a icona. Serve perché la sincronizzazione giornaliera con il
# portale avviene solo a server acceso. Non richiede privilegi di amministratore.
#
# Uso (PowerShell, dalla cartella del progetto):
#   .\scripts\windows\avvio_automatico.ps1             -> installa / aggiorna l'avvio automatico
#   .\scripts\windows\avvio_automatico.ps1 -Rimuovi    -> toglie l'avvio automatico
#   .\scripts\windows\avvio_automatico.ps1 -Stato      -> mostra se è installato
# Se Windows blocca gli script: powershell -ExecutionPolicy Bypass -File .\scripts\windows\avvio_automatico.ps1
param(
  [switch]$Rimuovi,
  [switch]$Stato
)

$ErrorActionPreference = 'Stop'
$taskName = 'Wattly - server'
$appDir = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue

if ($Stato) {
  if ($existing) { "Avvio automatico INSTALLATO (stato attività: $($existing.State))." } else { 'Avvio automatico NON installato.' }
  return
}

if ($Rimuovi) {
  if ($existing) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    'Avvio automatico rimosso. Il server non partirà più da solo all''accesso.'
  } else {
    'Avvio automatico non presente: niente da rimuovere.'
  }
  return
}

if (-not (Test-Path (Join-Path $appDir 'web\dist\index.html'))) {
  throw "Interfaccia non compilata: eseguire prima 'npm run build' nella cartella $appDir."
}
$npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
if (-not $npm) { throw 'npm non trovato nel PATH: installare Node.js.' }

# cmd /c con finestra ridotta a icona: il log del server resta visibile aprendo la finestra.
$arguments = "/c start ""Wattly - server"" /min cmd /c ""cd /d ""$appDir"" && node scripts\prepara-avvio.mjs && ""$npm"" run start"""
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $arguments -WorkingDirectory $appDir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'Avvia il server di Wattly (porta 3000) all''accesso, per la sincronizzazione giornaliera con il portale.' -Force | Out-Null

"Avvio automatico installato: al prossimo accesso a Windows il server partirà da solo (finestra ridotta a icona)."
'Per avviarlo subito senza riaccedere: Start-ScheduledTask -TaskName "' + $taskName + '"  (solo se il server non è già acceso).'
'Per toglierlo: .\scripts\windows\avvio_automatico.ps1 -Rimuovi'
