@echo off
setlocal EnableExtensions EnableDelayedExpansion

title CodeMind X - Launcher

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

set "BACKEND_DIR=%ROOT%\backend"
set "VENV_PY=%BACKEND_DIR%\.venv\Scripts\python.exe"
set "BACKEND_ENTRY=%BACKEND_DIR%\app\main.py"
set "FRONTEND_DIR=%ROOT%\frontend"
set "FRONTEND_PKG=%FRONTEND_DIR%\package.json"
set "NODE_MODULES=%FRONTEND_DIR%\node_modules"

set "BACKEND_PORT=8000"
set "FRONTEND_PORT=5173"
set "APP_URL=http://127.0.0.1:%FRONTEND_PORT%"
set "API_HEALTH_URL=http://127.0.0.1:%BACKEND_PORT%/api/health"

set "SKIP_BROWSER=0"
set "SKIP_PAUSE=0"
for %%A in (%*) do (
    if /I "%%~A"=="--no-browser" set "SKIP_BROWSER=1"
    if /I "%%~A"=="--no-pause" set "SKIP_PAUSE=1"
)

echo ============================================================
echo   CodeMind X - Windows Development Launcher
echo ============================================================
echo.

REM --- 1. Validate project structure and Python virtual environment ---
if not exist "%BACKEND_ENTRY%" (
    echo [ERROR] Backend entry point not found:
    echo         "%BACKEND_ENTRY%"
    echo.
    goto :error_exit
)

if not exist "%VENV_PY%" (
    echo [ERROR] Python virtual environment not found at:
    echo         "%VENV_PY%"
    echo.
    echo [FIX]   Create it and install backend dependencies:
    echo         cd /d "%BACKEND_DIR%"
    echo         python -m venv .venv
    echo         .venv\Scripts\python.exe -m pip install -r requirements.txt
    echo.
    goto :error_exit
)

"%VENV_PY%" -c "import fastapi, uvicorn" >nul 2>&1
if errorlevel 1 (
    echo [ERROR] FastAPI or Uvicorn is missing inside the Python virtual environment.
    echo.
    echo [FIX]   Run:
    echo         "%VENV_PY%" -m pip install -r "%BACKEND_DIR%\requirements.txt"
    echo.
    goto :error_exit
)

REM --- 2. Validate Node / npm.cmd and frontend dependencies ---
if not exist "%FRONTEND_PKG%" (
    echo [ERROR] Frontend package.json not found:
    echo         "%FRONTEND_PKG%"
    echo.
    goto :error_exit
)

where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js / npm.cmd was not found on PATH.
    echo.
    echo [FIX]   Install Node.js LTS from https://nodejs.org/ and reopen your terminal.
    echo.
    goto :error_exit
)

if not exist "%NODE_MODULES%" (
    echo [ERROR] Frontend node_modules folder not found at:
    echo         "%NODE_MODULES%"
    echo.
    echo [FIX]   Install frontend dependencies:
    echo         cd /d "%FRONTEND_DIR%"
    echo         npm.cmd install
    echo.
    goto :error_exit
)

echo [OK] Verified Python venv and Node dependencies.
echo.

REM --- 3. Start FastAPI backend unless port 8000 is already listening ---
call :is_port_listening %BACKEND_PORT%
if "!PORT_ACTIVE!"=="1" (
    echo [SKIP] FastAPI backend is already running on port %BACKEND_PORT%.
) else (
    echo [START] Launching FastAPI backend on http://127.0.0.1:%BACKEND_PORT% ...
    start "CodeMind X - Backend" /D "%BACKEND_DIR%" cmd /k ".venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port %BACKEND_PORT%"
)

REM --- 4. Start Vite frontend unless port 5173 is already listening ---
call :is_port_listening %FRONTEND_PORT%
if "!PORT_ACTIVE!"=="1" (
    echo [SKIP] Frontend Vite server is already running on port %FRONTEND_PORT%.
) else (
    echo [START] Launching Vite frontend on %APP_URL% ...
    start "CodeMind X - Frontend" /D "%FRONTEND_DIR%" cmd /k "npm.cmd run dev -- --host --port %FRONTEND_PORT%"
)

REM --- 5. Wait until backend /api/health returns 200 and frontend port is listening ---
echo.
echo [WAIT] Waiting for backend health check and frontend server...
set /a TRIES=0
:wait_loop
set /a TRIES+=1
set "BE_READY=0"
"%VENV_PY%" -c "import urllib.request; r = urllib.request.urlopen('%API_HEALTH_URL%', timeout=1); exit(0 if r.status == 200 else 1)" >nul 2>&1
if not errorlevel 1 set "BE_READY=1"
call :is_port_listening %FRONTEND_PORT%
set "FE_UP=!PORT_ACTIVE!"
if "!BE_READY!"=="1" if "!FE_UP!"=="1" goto :servers_ready
if !TRIES! GEQ 25 goto :servers_timeout
ping -n 2 127.0.0.1 >nul
goto :wait_loop

:servers_timeout
echo [WARN] Timed out waiting for one or both ports %BACKEND_PORT%, %FRONTEND_PORT%.
echo        Check the Backend and Frontend terminal windows for error details.
goto :maybe_open_browser

:servers_ready
echo [OK] Backend and Frontend ports are listening.

:maybe_open_browser
if "%SKIP_BROWSER%"=="1" (
    echo [INFO] Skipping browser launch.
) else (
    echo [OPEN] Opening %APP_URL% in your default browser...
    start "" "%APP_URL%"
)

echo.
echo ============================================================
echo   CodeMind X URLs:
echo     Frontend UI : %APP_URL%
echo     Backend API : http://127.0.0.1:%BACKEND_PORT%/docs
echo     Health Check: %API_HEALTH_URL%
echo.
echo   Keep the Backend and Frontend windows open while using the app.
echo   Run stop.bat to shut down both services cleanly.
echo ============================================================
echo.
if "%SKIP_PAUSE%"=="0" pause
exit /b 0

:error_exit
echo Launcher stopped due to missing prerequisites.
if "%SKIP_PAUSE%"=="0" pause
exit /b 1

:is_port_listening
set "PORT_ACTIVE=0"
for /f "tokens=1,2,3,4,5" %%A in ('netstat -ano -p TCP ^| findstr /R /C:":%~1 .*LISTENING"') do (
    set "PORT_ACTIVE=1"
)
exit /b 0
