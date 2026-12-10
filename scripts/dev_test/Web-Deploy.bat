@echo off
setlocal
title Farm Book - Web Deploy
echo ==========================================
echo  Farm Book - WEB DEPLOY (Firebase Hosting)
echo ==========================================
echo.

cd /d "%~dp0..\.."
if not exist "package.json" (
    echo [ERROR] Could not find project root.
    pause
    exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js was not found.
    pause
    exit /b 1
)
where firebase >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Firebase CLI was not found. Install it with: npm install --global firebase-tools
    pause
    exit /b 1
)
if not exist "node_modules\.bin\vite.cmd" (
    echo Installing project dependencies...
    call npm ci
    if errorlevel 1 (
        echo [ERROR] Dependency installation failed. Nothing was deployed.
        pause
        exit /b 1
    )
)

echo Building the current source...
call npm run build
if errorlevel 1 (
    echo [ERROR] Build failed. Nothing was deployed.
    pause
    exit /b 1
)
if not exist "dist\index.html" (
    echo [ERROR] Build output is missing. Nothing was deployed.
    pause
    exit /b 1
)

echo Deploying Hosting only (Firestore rules and data are not deployed)...
call firebase deploy --only hosting
if errorlevel 1 (
    echo [ERROR] Hosting deploy failed.
    echo If Firebase reports expired credentials, run: firebase login --reauth
    pause
    exit /b 1
)

echo.
echo [OK] Farm Book web app deployed.
echo If the browser still shows an older build, hard refresh with Ctrl+Shift+R.
pause
