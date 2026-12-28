@echo off
cd /d "%~dp0"
rem A release has the app already built, the source code builds it first.
if not exist src goto run
if not exist node_modules call npm install
call npm run build
if errorlevel 1 goto end
:run
node dist\quiz.cjs
:end
pause
