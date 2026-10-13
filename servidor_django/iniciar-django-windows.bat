@echo off
title Painel de Manutencao - Django (Windows)
cd /d "%~dp0"

if not exist .venv (
    echo Criando ambiente Python...
    python -m venv .venv
    call .venv\Scripts\activate.bat
    pip install -r requirements-windows.txt
) else (
    call .venv\Scripts\activate.bat
)

rem IPs que podem alterar conexao/unidades (separe por virgula)
if "%ADMIN_IPS%"=="" set ADMIN_IPS=127.0.0.1

echo Django em http://127.0.0.1:8000 (o nginx deve estar na frente, na porta 80)
waitress-serve --listen=127.0.0.1:8000 --threads=8 --channel-timeout=300 painel.wsgi:application
pause
