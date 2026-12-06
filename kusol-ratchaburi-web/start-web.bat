@echo off
setlocal
cd /d "%~dp0"

set "PY_CMD="
py -c "import sys" >nul 2>&1 && set "PY_CMD=py"
if not defined PY_CMD (
    python -c "import sys" >nul 2>&1 && set "PY_CMD=python"
)

if not defined PY_CMD (
    echo [ERROR] Python is not installed.
    pause
    exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
    echo Creating virtual environment...
    %PY_CMD% -m venv .venv
)

".venv\Scripts\python.exe" -c "import aiohttp, dotenv" >nul 2>&1
if errorlevel 1 (
    echo Installing required packages...
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
)

echo Starting Kusol Ratchaburi Shift Web Server on http://localhost:8080 ...
".venv\Scripts\python.exe" server.py
pause
