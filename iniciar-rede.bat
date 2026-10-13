@echo off
title Painel de Manutencao - Unimed Maceio (rede)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0app\servidor.ps1" -Rede
pause
