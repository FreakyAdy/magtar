@echo off
setlocal
title Magtar Launcher
cd /d "%~dp0"

echo.
echo ============================================================
echo   Magtar - Local AI System Builder
echo ============================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js was not found on PATH.
  echo Please install Node.js 22.12+ ^(https://nodejs.org/^) and re-run start-magtar.bat.
  pause
  exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm was not found on PATH.
  echo Please install Node.js ^(includes npm^) from https://nodejs.org/ and re-run start-magtar.bat.
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node -v') do set "NODE_VER=%%v"
echo [OK] Node.js %NODE_VER%
node -e "const [maj,min]=process.versions.node.split('.').map(Number); if(maj<22||(maj===22&&min<12)) process.exit(1);"
if errorlevel 1 (
  echo [WARN] Magtar expects Node.js 22.12 or newer. Continuing anyway...
)

if not exist "node_modules\vite\package.json" (
  echo.
  echo [SETUP] Installing Magtar dependencies for the first time...
  call npm install
  if errorlevel 1 (
    echo.
    echo [ERROR] npm install failed. Check your network connection and try again.
    pause
    exit /b 1
  )
) else (
  echo [OK] Dependencies already installed.
)

where opencode >nul 2>&1
if errorlevel 1 (
  echo [INFO] OpenCode CLI ^("opencode"^) was not found on PATH.
  echo        For 1-click OpenCode ACP, install OpenCode from https://opencode.ai
  echo        and sign in once with "opencode auth login".
  echo        You can also connect Ollama, LM Studio, or an API key in Settings.
) else (
  echo [OK] OpenCode CLI detected. Click "Connect OpenCode" once Magtar opens.
)

if "%NO_PROXY%"=="" (
  set "NO_PROXY=127.0.0.1,localhost,::1"
) else (
  echo %NO_PROXY% | findstr /i "127.0.0.1" >nul || set "NO_PROXY=%NO_PROXY%,127.0.0.1,localhost,::1"
)
set "no_proxy=%NO_PROXY%"

if /i "%~1"=="--check" (
  echo.
  echo [CHECK] Launcher preflight passed.
  exit /b 0
)

powershell -NoProfile -Command "$ready=$false; try { $r=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 2; if($r.StatusCode -eq 200){ $ready=$true } } catch {}; if(-not $ready){ $ol=(Get-Command ollama -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source); if(-not $ol){ $candidate=Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'; if(Test-Path $candidate){ $ol=$candidate } }; if($ol){ Write-Host '[START] Starting local Ollama server at http://127.0.0.1:11434 ...'; Start-Process -FilePath $ol -ArgumentList @('serve') -WindowStyle Minimized } }"

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:1420/' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if %errorlevel%==0 (
  echo.
  echo [OK] Magtar is already running at http://127.0.0.1:1420/
  echo      Opening browser...
  start "" "http://127.0.0.1:1420/"
  timeout /t 3 /nobreak >nul
  exit /b 0
)

echo.
echo [START] Starting Magtar at http://127.0.0.1:1420/
echo         Your browser will open automatically as soon as it is ready.
echo         Keep this window open while using Magtar ^(Ctrl+C to stop^).
echo.

start "" /b powershell -NoProfile -Command "for ($i=0; $i -lt 60; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:1420/' -TimeoutSec 2; if ($r.StatusCode -eq 200) { Start-Process 'http://127.0.0.1:1420/'; exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }"

call npm run dev
if errorlevel 1 (
  echo.
  echo [ERROR] Magtar stopped unexpectedly. See details above.
  pause
  exit /b 1
)
