@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

rem Node: prefer the system install, fall back to PATH
set "NODE_EXE=D:\software\node\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"

if not exist "data\_logs" mkdir "data\_logs"
set "LOG=data\_logs\update.log"

echo [%date% %time%] start >> "%LOG%"

"%NODE_EXE%" scripts\fetch.mjs >> "%LOG%" 2>&1
if errorlevel 1 echo [%date% %time%] fetch failed, rebuild with last snapshot >> "%LOG%"

"%NODE_EXE%" scripts\render.mjs >> "%LOG%" 2>&1
if errorlevel 1 echo [%date% %time%] render failed >> "%LOG%"

echo [%date% %time%] done >> "%LOG%"
endlocal
