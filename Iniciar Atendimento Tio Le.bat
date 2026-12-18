@echo off
chcp 65001 >nul
title Restaurante Rancho do Tio Le - Atendimento WhatsApp
start "" http://localhost:8080/
powershell -ExecutionPolicy Bypass -File "%~dp0server.ps1"
pause
