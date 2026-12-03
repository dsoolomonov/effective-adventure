@echo off
REM ── Barrel Terminal — Bloomberg live-price bridge (one-click launcher) ──
REM 1. Install Python 3 from python.org (tick "Add python.exe to PATH").
REM 2. Double-click this file. First run installs dependencies automatically.
REM 3. Keep the Bloomberg Terminal + your live price workbook open.

cd /d "%~dp0"

where py >nul 2>nul
if %errorlevel%==0 (set PY=py -3) else (set PY=python)

REM Install xlwings only if it is missing: upgrading a conda (Anaconda) copy with pip breaks it.
%PY% -c "import xlwings" >nul 2>nul
if not %errorlevel%==0 (
  echo Installing xlwings...
  %PY% -m pip install --quiet xlwings
)

if not exist bridge_config.json (
  echo.
  echo  bridge_config.json not found.
  echo  Copy bridge_config.example.json to bridge_config.json and paste your token.
  echo.
  pause
  exit /b 1
)

%PY% -c "import json,sys; sys.exit(0 if json.load(open('bridge_config.json')).get('mode')=='blpapi' else 1)" >nul 2>nul
if %errorlevel%==0 goto start
%PY% -c "import xlwings" >nul 2>nul
if not %errorlevel%==0 (
  echo.
  echo  xlwings is installed but broken. Double-click fix_xlwings.bat, then run this again.
  echo.
  pause
  exit /b 1
)

:start
echo Starting bridge...  (close this window to stop)
%PY% bloomberg_bridge.py
pause
