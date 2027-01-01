@echo off
rem Chiude Wattly in modo ordinato, per tutti quelli che lo stanno usando.
cd /d "%~dp0"
if not exist "node\node.exe" goto nozip
"node\node.exe" "scripts\windows\avvia_installato.mjs" --chiudi
if not errorlevel 1 exit /b 0
pause
exit /b 1
:nozip
echo Aprire questo file dalla cartella di Wattly estratta dallo ZIP.
echo Open this file from the Wattly folder extracted from the ZIP.
pause
exit /b 1
