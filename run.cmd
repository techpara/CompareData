@echo off
cd /d "%~dp0"
if not exist "dist\CompareData.exe" call build.cmd
start "" "dist\CompareData.exe" %*
