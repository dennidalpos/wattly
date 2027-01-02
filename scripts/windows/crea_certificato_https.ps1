# Crea un certificato HTTPS per Wattly (autofirmato, valido 5 anni) in data\https\certificato.pfx.
# Da usare prima di rendere Wattly raggiungibile fuori dall'ufficio, o per cifrare le password in rete locale.
# Uso (PowerShell, dalla cartella del progetto):  .\scripts\windows\crea_certificato_https.ps1 -Nomi "wattly.ufficio","192.168.1.10"
# Al riavvio Wattly risponde su https://<nome o IP>:3000. I browser segnalano il certificato come
# "non attendibile" finché non lo si importa come attendibile sui PC dei colleghi (file data\https\certificato.cer).
# Con un tunnel (es. Cloudflare) il certificato pubblico è gestito dal tunnel e questo passaggio non serve.
param([string[]]$Nomi = @('localhost'))
$ErrorActionPreference = 'Stop'
$app = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
# Versione installata (Node nella propria cartella): i dati stanno in %LOCALAPPDATA%\Wattly\data. Dai sorgenti in data, o in APP_DATA_DIR
$dir = if (Test-Path (Join-Path $app 'node\node.exe')) { Join-Path $env:LOCALAPPDATA 'Wattly\data\https' } elseif ($env:APP_DATA_DIR) { Join-Path $env:APP_DATA_DIR 'https' } else { Join-Path $app 'data\https' }
New-Item -ItemType Directory -Force $dir | Out-Null
$ips = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '169.*' }).IPAddress
$tutti = @($Nomi + $ips + 'localhost' | Select-Object -Unique)
# Si crea in memoria, senza passare dall'archivio certificati di Windows. Gli indirizzi IP vanno scritti come IP:
# scritti come nomi i browser non li riconoscono e segnalano il certificato anche dopo averlo importato.
$san = New-Object System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder
foreach ($n in $tutti) {
  if ($n -match '^\d{1,3}(\.\d{1,3}){3}$' -or $n -match ':') { $san.AddIpAddress([System.Net.IPAddress]::Parse($n)) } else { $san.AddDnsName($n) }
}
$rsa = [System.Security.Cryptography.RSA]::Create(2048)
$nome = New-Object System.Security.Cryptography.X509Certificates.X500DistinguishedName "CN=$($tutti[0])"
$req = New-Object System.Security.Cryptography.X509Certificates.CertificateRequest $nome, $rsa, ([System.Security.Cryptography.HashAlgorithmName]::SHA256), ([System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
$req.CertificateExtensions.Add($san.Build())
$req.CertificateExtensions.Add((New-Object System.Security.Cryptography.X509Certificates.X509KeyUsageExtension ([System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]'DigitalSignature, KeyEncipherment'), $true))
$usi = New-Object System.Security.Cryptography.OidCollection
[void]$usi.Add((New-Object System.Security.Cryptography.Oid '1.3.6.1.5.5.7.3.1'))
$req.CertificateExtensions.Add((New-Object System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension $usi, $false))
$cert = $req.CreateSelfSigned([DateTimeOffset]::Now.AddDays(-1), [DateTimeOffset]::Now.AddYears(5))
$pfxPassword = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ })
[IO.File]::WriteAllBytes((Join-Path $dir 'certificato.pfx'), $cert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, $pfxPassword))
[IO.File]::WriteAllBytes((Join-Path $dir 'certificato.cer'), $cert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Cert))
Set-Content -Path (Join-Path $dir 'password.txt') -Value $pfxPassword -NoNewline
Write-Host "Certificato creato per: $($tutti -join ', ')" -ForegroundColor Green
Write-Host 'Riavviare Wattly: rispondera'' su https://...:3000'
