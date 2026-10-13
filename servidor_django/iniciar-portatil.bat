@echo off
setlocal
title Painel de Manutencao - Django + nginx (portatil)
cd /d "%~dp0"

set "RT=%~dp0runtime"
set "NG=%RT%\nginx-1.26.2"
if "%PORTA%"=="" set PORTA=8080
if "%ADMIN_IPS%"=="" set ADMIN_IPS=127.0.0.1,::1

if not exist "%RT%\python\python.exe" (
    echo Python portatil nao encontrado em %RT%\python
    pause
    exit /b 1
)
if not exist "%NG%\nginx.exe" (
    echo nginx nao encontrado em %NG%
    pause
    exit /b 1
)

rem Gera a configuracao do nginx com o caminho real do painel e a porta escolhida
powershell -NoProfile -Command "$raiz=(Resolve-Path '..\app\public').Path -replace '\\','/'; (Get-Content 'deploy\nginx-windows.conf' -Raw) -replace 'C:/painel/app/public',$raiz -replace 'listen 80;','listen %PORTA%;' | Set-Content -Encoding ASCII '%NG%\conf\nginx.conf'"

start "nginx" /d "%NG%" /b "%NG%\nginx.exe"

echo.
echo Painel em http://127.0.0.1:%PORTA%
echo Para encerrar, feche esta janela (ou pressione Ctrl+C).
echo.
"%RT%\python\python.exe" -m waitress --listen=127.0.0.1:8000 --threads=8 --channel-timeout=300 painel.wsgi:application

"%NG%\nginx.exe" -p "%NG%" -s quit
pause
