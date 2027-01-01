@echo off
setlocal
cd /d "%~dp0"
if not exist "..\SharedKit\Code\desktop\Techpara.Common.Wpf\Techpara.Common.Wpf.csproj" (
  echo The shared library is missing: CompareData needs the SharedKit folder next to its own folder.
  goto :fail
)
set DIST=%~dp0dist
set BASE=-c Release -r win-x64 --self-contained false -p:DebugType=none
set SINGLE=-p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true

rem A running copy locks the exe and makes the bundler fail.
taskkill /im CompareData.exe /f >nul 2>&1
timeout /t 1 /nobreak >nul

rem Start clean so files from an older folder build don't linger next to the single exe.
if exist "%DIST%" rmdir /s /q "%DIST%"

echo.
echo Publishing CompareData...
rem Single file: the page (wwwroot) and the WebView2 loader are packed inside CompareData.exe.
dotnet publish src\CompareData.App\CompareData.App.csproj %BASE% %SINGLE% -o "%DIST%"
if errorlevel 1 (
  echo.
  echo Single-file packing failed - retrying as a normal folder build...
  dotnet publish src\CompareData.App\CompareData.App.csproj %BASE% -o "%DIST%" || goto :fail
)

copy /y README.md "%DIST%\README.md" >nul

echo.
echo Done:
echo   %DIST%\CompareData.exe   (runs on its own - copy it anywhere)
echo.
echo Start it once so it adds "Select Left Side to Compare" to the Explorer right-click menu.
echo.
pause
exit /b 0

:fail
echo.
echo BUILD FAILED - copy the errors above and send them to Claude.
pause
exit /b 1
