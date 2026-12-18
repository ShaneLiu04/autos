@echo off
setlocal
cd /d "%~dp0"
if not exist "agentic-os\node_modules\electron\cli.js" (
  echo Run npm.cmd --prefix agentic-os ci first, then launch AutOS again.
  pause
  exit /b 1
)
call npm.cmd --prefix agentic-os run native
exit /b %errorlevel%
