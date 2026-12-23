@echo off
title Wattly - server LAN
cd /d "%~dp0"
echo ============================================================
echo   WATTLY - SERVER LAN
echo ============================================================
echo.
rem Installa i componenti e ricompila se il programma e' stato aggiornato
node scripts\prepara-avvio.mjs
if errorlevel 1 (
  echo Preparazione non riuscita: vedere i messaggi sopra.
  pause
  exit /b 1
)
set PROTO=http
if exist "data\https\certificato.pfx" set PROTO=https
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do (
  echo   Accesso colleghi in LAN: %PROTO%:%%a:3000
)
echo   Accesso locale:          %PROTO%://localhost:3000
echo   Registro del server:     data\logs
echo.
start "" %PROTO%://localhost:3000
rem npm e' un file .cmd: senza call questa finestra si chiuderebbe con lui, senza mostrare l'errore
call npm run start
pause
