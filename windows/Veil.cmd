@echo off
setlocal
cd /d "%~dp0"
set "PROFILE_ROOT=%LOCALAPPDATA%\Veil"
set "PORT=48739"
set "BUN_INSTALL_AUTO=disable"
if not defined GRU_OPEN_UI set "GRU_OPEN_UI=1"
set "VEIL_LAUNCHER=1"
:launch
"%~dp0bun.exe" --no-install src\main.ts
if "%errorlevel%"=="42" goto update
if errorlevel 1 pause
exit /b
:update
set "GRU_OPEN_UI=0"
copy /y "%~dp0bun.exe" "%PROFILE_ROOT%\updates\updater.exe" >nul || (
  echo failed >"%PROFILE_ROOT%\updates\failed"
  goto launch
)
rem Read the entire block before Setup replaces this batch file.
(
  "%PROFILE_ROOT%\updates\updater.exe" --no-install src\updates\install.ts
  del /q "%PROFILE_ROOT%\updates\updater.exe"
  goto launch
)
