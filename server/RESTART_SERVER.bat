@echo off
echo ========================================
echo Restarting Backend Server
echo ========================================
echo.

REM Find and kill Node process on port 8081
echo Looking for process on port 8081...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr :8081') do (
    echo Found PID: %%a
    taskkill /PID %%a /F
)

echo.
echo Waiting 2 seconds...
timeout /t 2 /nobreak >nul

echo.
echo Starting server...
cd /d "%~dp0"
start cmd /k "npm start"

echo.
echo ========================================
echo Server restart initiated!
echo ========================================
echo.
echo A new window should open with the server running.
echo Check it for startup messages.
echo.
pause
