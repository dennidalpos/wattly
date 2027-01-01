# Crea il Setup locale di Wattly con npm run setup (installer/setup_locale.mjs) e cancella le build locali precedenti.
# Il Setup si chiama Wattly-<versione>-build.<numero>-Setup.exe: il numero di build è il conteggio dei commit fino a HEAD.
# Uso: powershell -NoProfile -File installer\crea_setup.ps1 [-ConservaVecchi] [-WhatIf]
# Le build vecchie sono le cartelle setup\*_locale: non tocca mai setup\*_pubblicato, setup\strumenti, setup\reinstallo.
[CmdletBinding(SupportsShouldProcess)]
param(
  [switch]$ConservaVecchi
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$setup = Join-Path $root 'setup'
$versione = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$commit = & git -C $root rev-parse --short HEAD
if ($LASTEXITCODE -ne 0) { throw 'git rev-parse non riuscito: il Setup si crea da un checkout git.' }
$nuova = "${versione}_$($commit.Trim())_locale"
$vecchie = @(Get-ChildItem -LiteralPath $setup -Directory -Filter '*_locale' -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne $nuova })

if ($PSCmdlet.ShouldProcess('Wattly', 'Creare il Setup locale (npm run setup)')) {
  Push-Location $root
  try {
    & npm run setup
    if ($LASTEXITCODE -ne 0) { throw "npm run setup: codice $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}

if (-not $ConservaVecchi) {
  foreach ($d in $vecchie) {
    if ($PSCmdlet.ShouldProcess($d.FullName, 'Cancellare la build locale precedente')) {
      Remove-Item -LiteralPath $d.FullName -Recurse -Force
    }
  }
}
