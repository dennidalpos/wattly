# Crea un certificato HTTPS per Wattly (autofirmato, valido 5 anni) in data\https\certificato.pfx.
# Da usare prima di rendere Wattly raggiungibile fuori dall'ufficio, o per cifrare le password in rete locale.
# Uso (PowerShell, dalla cartella del progetto):  .\scripts\windows\crea_certificato_https.ps1 -Nomi "wattly.ufficio","192.168.1.10"
# Al riavvio Wattly risponde su https://<nome o IP>:3000. I browser segnalano il certificato come
# "non attendibile" finché non lo si importa come attendibile sui PC dei colleghi (file data\https\certificato.cer).
# Con un tunnel (es. Cloudflare) il certificato pubblico è gestito dal tunnel e questo passaggio non serve.
param([string[]]$Nomi = @('localhost'))
$ErrorActionPreference = 'Stop'
$app = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
# Versione installata (Node nella propria cartella): i dati stanno in %LOCALAPPDATA%\Wattly\data
$dir = if (Test-Path (Join-Path $app 'node\node.exe')) { Join-Path $env:LOCALAPPDATA 'Wattly\data\https' } else { Join-Path $app 'data\https' }
New-Item -ItemType Directory -Force $dir | Out-Null
$ips = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '169.*' }).IPAddress
$tutti = @($Nomi + $ips + 'localhost' | Select-Object -Unique)
$cert = New-SelfSignedCertificate -DnsName $tutti -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddYears(5) -FriendlyName 'Wattly' -KeyExportPolicy Exportable
$pfxPassword = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ })
Export-PfxCertificate -Cert $cert -FilePath (Join-Path $dir 'certificato.pfx') -Password (ConvertTo-SecureString $pfxPassword -AsPlainText -Force) | Out-Null
Export-Certificate -Cert $cert -FilePath (Join-Path $dir 'certificato.cer') | Out-Null
Set-Content -Path (Join-Path $dir 'password.txt') -Value $pfxPassword -NoNewline
Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)"
Write-Host "Certificato creato per: $($tutti -join ', ')" -ForegroundColor Green
Write-Host 'Riavviare Wattly: rispondera'' su https://...:3000'
