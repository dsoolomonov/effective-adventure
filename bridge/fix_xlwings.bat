@echo off
REM ── Repairs a broken xlwings install (e.g. "Permission denied ... xlwings\__init__.py"
REM    after pip tried to upgrade Anaconda's copy). Double-click; accept the admin prompt.

net session >nul 2>&1
if not %errorlevel%==0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
cd /d "%~dp0"

set "PYEXE="
if exist "%USERPROFILE%\AppData\Local\anaconda3\python.exe" set "PYEXE=%USERPROFILE%\AppData\Local\anaconda3\python.exe"
if not defined PYEXE if exist "%USERPROFILE%\anaconda3\python.exe" set "PYEXE=%USERPROFILE%\anaconda3\python.exe"
if not defined PYEXE (
  where py >nul 2>nul && (set "PYEXE=py -3") || (set "PYEXE=python")
)
echo Using Python: %PYEXE%
echo.
echo Close Excel and the bridge window first, then
pause

for /f "delims=" %%S in ('%PYEXE% -c "import sysconfig;print(sysconfig.get_paths()['purelib'])"') do set "SP=%%S"
echo site-packages: %SP%

if exist "%SP%\xlwings" (
  echo Resetting permissions on the old xlwings folder...
  takeown /f "%SP%\xlwings" /r /d y >nul 2>nul
  icacls "%SP%\xlwings" /reset /t /c /q >nul 2>nul
  rmdir /s /q "%SP%\xlwings"
)

echo Reinstalling xlwings 0.36.17...
%PYEXE% -m pip install --force-reinstall --no-deps --ignore-installed xlwings==0.36.17

echo.
%PYEXE% -c "import xlwings; print('xlwings OK:', xlwings.__version__)"
echo.
echo If it says "xlwings OK", open Excel with your workbooks and double-click run_bridge.bat.
pause
