@echo off
setlocal
title Enviar projeto para o GitHub
cd /d "%~dp0"

set "GIT=%~dp0servidor_django\runtime\mingit\cmd\git.exe"
if not exist "%GIT%" set "GIT=git"

echo Crie antes um repositorio PRIVADO e VAZIO em https://github.com/new
echo (sem README, sem .gitignore, sem licenca).
echo.
set /p URL=Cole a URL do repositorio (ex.: https://github.com/usuario/painel-manutencao.git): 
if "%URL%"=="" (
    echo Nenhuma URL informada.
    pause
    exit /b 1
)

"%GIT%" remote remove origin >nul 2>&1
"%GIT%" remote add origin "%URL%"

echo.
echo Quando pedir login: usuario = seu usuario do GitHub
echo                     senha   = um Personal Access Token (nao a senha da conta)
echo Token: GitHub - Settings - Developer settings - Personal access tokens - Fine-grained
echo        (acesso so a este repositorio, permissao "Contents: Read and write")
echo.
"%GIT%" push -u origin main
echo.
if %errorlevel% equ 0 (echo Enviado com sucesso.) else (echo O envio falhou. Confira a URL e o token.)
pause
