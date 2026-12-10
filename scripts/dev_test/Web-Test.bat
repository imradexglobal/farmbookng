@echo off
setlocal
title Farm Book - Local Web Test (Live Firebase)
echo ==========================================
echo  Farm Book - LOCAL WEB TEST
echo  Uses the live Firebase project
echo ==========================================
echo.
echo WARNING: Saves made in this local app change live farm data.
echo This local web server requires an internet connection.
echo.

cd /d "%~dp0..\.."
if not exist "package.json" (
    echo [ERROR] Could not find project root.
    pause
    exit /b 1
)

echo [1/3] Checking Node.js...
where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js was not found. Install Node.js, then retry.
    pause
    exit /b 1
)

if not exist "node_modules\.bin\vite.cmd" (
    echo [2/3] Installing project dependencies...
    call npm ci
    if errorlevel 1 (
        echo [ERROR] Dependency installation failed.
        pause
        exit /b 1
    )
) else (
    echo [2/3] Project dependencies are ready.
)

echo [3/3] Starting the local site at http://localhost:3002 ...
echo Sign in using your existing farm account. Data reads and writes use live Firebase.
set "VITE_USE_EMULATOR="
call npm run dev -- --host localhost --port 3002 --strictPort --open
echo.
echo Web test stopped.
pause
