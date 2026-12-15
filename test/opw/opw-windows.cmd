@echo off
rem Onda Player Web per Windows: Edge a tutto schermo sulla pagina degli schermi di Onda, all'avvio di Windows.
rem Scaricato da Onda Console (Schermi > Aggiungi schermo > Onda Player Web): l'indirizzo di Onda e' gia' scritto qui.
rem Basta un doppio clic, senza diritti di amministratore. Per toglierlo: lo stesso file con il parametro /togli.
setlocal
set "ONDA_URL=http://127.0.0.1:8765/play/"
set "DIR=%LOCALAPPDATA%\OndaPlayerWeb"
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Onda Player Web.vbs"

if /i "%~1"=="/togli" goto togli

echo.
echo  Onda Player Web per Windows
echo  ---------------------------
echo  Indirizzo: %ONDA_URL%
echo.
mkdir "%DIR%" 2>nul

rem avvia.cmd: apre Edge con un profilo suo (identita' dello schermo e contenuti salvati restano) e lo riapre se si chiude
> "%DIR%\avvia.cmd" echo @echo off
>>"%DIR%\avvia.cmd" echo rem Onda Player Web: Edge a tutto schermo, riaperto se si chiude. Scritto da opw-windows.cmd.
>>"%DIR%\avvia.cmd" echo set "EDGE=%%ProgramFiles(x86)%%\Microsoft\Edge\Application\msedge.exe"
>>"%DIR%\avvia.cmd" echo if not exist "%%EDGE%%" set "EDGE=%%ProgramFiles%%\Microsoft\Edge\Application\msedge.exe"
>>"%DIR%\avvia.cmd" echo :ciclo
>>"%DIR%\avvia.cmd" echo start "" /wait "%%EDGE%%" --user-data-dir="%DIR%\profilo" --app="%ONDA_URL%" --start-fullscreen --no-first-run --no-default-browser-check --autoplay-policy=no-user-gesture-required --disable-features=Translate,msEdgeTranslate --disable-pinch --overscroll-history-navigation=0 --noerrdialogs --hide-crash-restore-bubble --disable-session-crashed-bubble
>>"%DIR%\avvia.cmd" echo timeout /t 5 /nobreak ^>nul
>>"%DIR%\avvia.cmd" echo goto ciclo

rem avvio con Windows, senza finestra nera
> "%STARTUP%" echo CreateObject("WScript.Shell").Run """%DIR%\avvia.cmd""", 0, False

rem schermo mai spento e PC mai in sospensione (con la corrente): il monitor lo spegne Onda fuori orario
powercfg /change monitor-timeout-ac 0 >nul 2>&1
powercfg /change standby-timeout-ac 0 >nul 2>&1
powercfg /change hibernate-timeout-ac 0 >nul 2>&1

echo  Fatto. Onda Player Web parte ora e a ogni accesso a Windows.
echo  Sullo schermo compare un codice: in Onda Console > Schermi > Aggiungi schermo > Onda Player Web.
echo  Per uscire dal tutto schermo: Alt+F4 (riparte dopo 5 secondi; per fermarlo: opw-windows.cmd /togli).
echo  Consigliato: accesso automatico a Windows (netplwiz) e "Ripristina dopo interruzione di corrente" nel BIOS.
echo.
wscript "%STARTUP%"
timeout /t 15
exit /b 0

:togli
del "%STARTUP%" 2>nul
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*OndaPlayerWeb*' -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1
echo  Onda Player Web non parte piu' all'avvio. Il profilo resta in %DIR% (cancellalo per dimenticare lo schermo).
timeout /t 10
exit /b 0
