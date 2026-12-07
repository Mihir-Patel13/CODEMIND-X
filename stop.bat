@echo off
setlocal EnableExtensions EnableDelayedExpansion

title CodeMind X - Stop Services

set "SKIP_PAUSE=0"
if /I "%~1"=="--no-pause" set "SKIP_PAUSE=1"

echo ============================================================
echo   CodeMind X - Stopping Running Services
echo ============================================================
echo.

set "STOPPED_ANY=0"

call :kill_port 8000 "FastAPI Backend"
call :kill_port 5173 "Vite Frontend"

echo.
if "!STOPPED_ANY!"=="0" (
    echo [INFO] No CodeMind X processes were listening on ports 8000 or 5173.
) else (
    echo [OK] CodeMind X services stopped cleanly.
)
echo.
if "%SKIP_PAUSE%"=="0" pause
exit /b 0

:kill_port
set "TARGET_PORT=%~1"
set "SERVICE_NAME=%~2"
set "FOUND=0"
for /f "tokens=5" %%P in ('netstat -ano -p TCP ^| findstr /R /C:":%TARGET_PORT% .*LISTENING"') do (
    if not "%%P"=="0" (
        set "FOUND=1"
        set "STOPPED_ANY=1"
        echo [STOP] Stopping %SERVICE_NAME% on port %TARGET_PORT% - PID %%P...
        taskkill /PID %%P /T /F >nul 2>&1
        if errorlevel 1 (
            echo [WARN] Could not terminate PID %%P - it may have already exited.
        ) else (
            echo [OK]   Terminated PID %%P and child processes.
        )
    )
)
if "!FOUND!"=="0" (
    echo [INFO] %SERVICE_NAME% on port %TARGET_PORT% is not running.
)
exit /b 0
