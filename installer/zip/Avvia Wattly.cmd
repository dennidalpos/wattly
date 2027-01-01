@echo off
rem Avvia Wattly e apre il browser. I dati stanno in %LOCALAPPDATA%\Wattly\data, non in questa cartella.
cd /d "%~dp0"
if not exist "node\node.exe" goto nozip
start "Wattly" /min "node\node.exe" "scripts\windows\avvia_installato.mjs" %*
exit /b 0
:nozip
echo Prima estrarre tutto lo ZIP in una cartella, poi aprire questo file da li'.
echo First extract the whole ZIP into a folder, then open this file from there.
pause
exit /b 1
