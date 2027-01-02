@echo off
cd /d "%~dp0"
echo Starting UMA Biometric Sync Agent (SBXPC -> Live VPS)...
node sync-to-vps.mjs
pause
