@echo off
setlocal
title Farm Book - Offline Web Test
echo ==========================================
echo  Farm Book - OFFLINE WEB TEST
echo  Local Auth + Firestore emulators
echo ==========================================
echo.

cd /d "%~dp0..\.."
if not exist "package.json" (
    echo [ERROR] Could not find project root.
    pause
    exit /b 1
)
if not exist "migration\autoxl_staging.db" (
    echo [ERROR] Local staging database is missing: migration\autoxl_staging.db
    pause
    exit /b 1
)

echo [1/4] Checking Node.js and Firebase CLI...
where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js was not found. Install Node.js, then retry.
    pause
    exit /b 1
)
where firebase >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Firebase CLI was not found. Install it with: npm install --global firebase-tools
    pause
    exit /b 1
)
if exist "%ProgramFiles%\Android\Android Studio\jbr\bin\java.exe" (
    set "JAVA_HOME=%ProgramFiles%\Android\Android Studio\jbr"
    set "PATH=%ProgramFiles%\Android\Android Studio\jbr\bin;%PATH%"
    echo Using Android Studio's bundled Java runtime.
)
call node scripts\dev_test\check-java.mjs
if errorlevel 1 (
    echo [ERROR] Firebase emulators require JDK 21 or newer.
    echo Install Microsoft OpenJDK 21, then open a new terminal and retry.
    pause
    exit /b 1
)

if not exist "node_modules\.bin\vite.cmd" (
    echo [2/4] Installing project dependencies...
    call npm ci
    if errorlevel 1 (
        echo [ERROR] Dependency installation failed.
        pause
        exit /b 1
    )
) else (
    echo [2/4] Project dependencies are ready.
)

echo [3/4] Starting isolated local Firebase emulators...
echo First run may need internet once to download emulator binaries.
start "Farm Book Local Emulators" /D "%CD%" cmd /k firebase emulators:start --only auth,firestore --project farmbookng

echo Waiting for Auth and Firestore emulators...
powershell -NoProfile -Command "$ports = @(8080,9099); $deadline = (Get-Date).AddSeconds(120); while ((Get-Date) -lt $deadline) { $ready = $true; foreach ($port in $ports) { $client = [System.Net.Sockets.TcpClient]::new(); try { $client.Connect('127.0.0.1', $port) } catch { $ready = $false } finally { $client.Dispose() } }; if ($ready) { exit 0 }; Start-Sleep -Seconds 1 }; exit 1"
if errorlevel 1 (
    echo [ERROR] Emulators did not start. Check the Farm Book Local Emulators window.
    pause
    exit /b 1
)

echo Importing the local staging data into the emulator only...
set "ADMIN_EMAIL="
set "ADMIN_PASSWORD="
set "FIREBASE_PROJECT_ID=farmbookng"
call node migration\3_migrate_db_to_firestore.mjs --emulator
if errorlevel 1 (
    echo [ERROR] Local emulator data import failed. No production data was changed.
    pause
    exit /b 1
)

echo [4/4] Starting the local web app at http://127.0.0.1:3000 ...
echo This test app uses only the local Auth and Firestore emulators.
echo Sign up in the emulator using the farm owner email to get local admin access.
set "VITE_USE_EMULATOR=true"
start "" "http://127.0.0.1:3000"
call npm run dev -- --host 127.0.0.1 --port 3000 --strictPort
echo.
echo Web test stopped. The emulator window can be closed separately.
pause
