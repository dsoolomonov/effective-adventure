@echo off
REM ── Repairs a broken xlwings install (e.g. "Permission denied ... xlwings\__init__.py"
REM    after pip tried to upgrade Anaconda's copy). Double-click; accept the admin prompt.
REM    Python never runs as administrator: only takeown/icacls/rmdir are elevated.

REM Same interpreter choice as run_bridge.bat, so we repair the Python the bridge uses.
where py >nul 2>nul
if %errorlevel%==0 (set PY=py -3) else (set PY=python)

REM Run Python from System32, not this folder, so no local module shadows the standard library.
cd /d "%SystemRoot%\System32"
echo Using: %PY%
%PY% -c "import sys; print(sys.executable)"
echo.
echo Close Excel and the bridge window first, then
pause

REM Locate the xlwings package without importing it (works for site and user-site installs).
set "XLW="
for /f "delims=" %%S in ('%PY% -c "import importlib.util as u, os; s=u.find_spec('xlwings'); p=list(s.submodule_search_locations)[0] if s and s.submodule_search_locations else ''; print(p if os.path.basename(p).lower()=='xlwings' else '')"') do set "XLW=%%S"
if defined XLW (
  echo Removing broken xlwings at "%XLW%" ^(admin prompt^)...
  powershell -NoProfile -Command "$q=[char]34; $p=$q+$env:XLW+$q; Start-Process -FilePath ($env:SystemRoot+'\System32\cmd.exe') -ArgumentList ('/c takeown /f '+$p+' /r /d y & icacls '+$p+' /reset /t /c /q & rmdir /s /q '+$p) -Verb RunAs -Wait"
)

echo Reinstalling xlwings 0.36.17...
%PY% -m pip install --force-reinstall --no-deps --ignore-installed xlwings==0.36.17

echo.
%PY% -c "import xlwings; print('xlwings OK:', xlwings.__version__)"
echo.
echo If it says "xlwings OK", open Excel with your workbooks and double-click run_bridge.bat.
pause
