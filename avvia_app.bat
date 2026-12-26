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
  for /f %%b in ("%%a") do echo   Accesso colleghi in LAN: %PROTO%://%%b:3000
)
echo   Accesso locale:          %PROTO%://localhost:3000
echo   Registro del server:     data\logs
echo.
rem Il browser si apre quando il server risponde: aprendolo subito, sui PC lenti la pagina resta in errore
start "" /b cmd /c "node scripts\aspetta-server.mjs %PROTO%://127.0.0.1:3000 && start %PROTO%://localhost:3000"
rem npm e' un file .cmd: senza call questa finestra si chiuderebbe con lui, senza mostrare l'errore
call npm run start
pause
