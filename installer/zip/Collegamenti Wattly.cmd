@echo off
rem Crea o toglie i collegamenti di Wattly sul desktop e nel menu Start, e l'avvio con Windows. Chiede prima che cosa fare.
cd /d "%~dp0"
if not exist "node\node.exe" goto nozip
"node\node.exe" "scripts\windows\collegamenti.mjs" %*
set RESULT=%errorlevel%
if "%~1"=="" pause
exit /b %RESULT%
:nozip
echo Aprire questo file dalla cartella di Wattly estratta dallo ZIP.
echo Open this file from the Wattly folder extracted from the ZIP.
pause
exit /b 1
