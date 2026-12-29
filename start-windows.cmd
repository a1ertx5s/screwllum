@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
where node >nul 2>&1 || goto :missing
where pnpm >nul 2>&1 || goto :missing
node -e "const [m,n]=process.versions.node.split('.').map(Number); if(m < 22 || (m === 22 && n < 19)) process.exit(1)" || goto :missing

if not defined SCREWLLUM_PORT set "SCREWLLUM_PORT=3840"
node -e "const port=Number(process.env.SCREWLLUM_PORT); if(!Number.isInteger(port)||port<1||port>65535||String(port)!==process.env.SCREWLLUM_PORT) process.exit(1); const s=require('node:net').createServer(); s.on('error',()=>process.exit(1)); s.listen(port,'127.0.0.1',()=>s.close())"
if errorlevel 1 (
  echo Cannot use this port. Check SCREWLLUM_PORT and other running services.
  goto :failed
)

if not exist "node_modules\.bin\tsc.cmd" (
  call pnpm install --frozen-lockfile
  if errorlevel 1 goto :failed
)
if not exist "screwllum-ui\node_modules\.bin\vite.cmd" (
  call pnpm --dir screwllum-ui install --frozen-lockfile
  if errorlevel 1 goto :failed
)

rem Always serve the live UI and API on the same loopback port.
set "VITE_API_BASE=/api"
call pnpm build
if errorlevel 1 goto :failed
call pnpm --dir screwllum-ui build:live
if errorlevel 1 goto :failed

echo Keep this window open. Press Ctrl+C to stop the service.
node apps\server\dist\src\index.js --host 127.0.0.1 --port %SCREWLLUM_PORT% --static-dir screwllum-ui\dist
if errorlevel 1 goto :failed
popd
exit /b 0

:missing
echo Install Node.js 22.19 or newer and pnpm 10.32.1, then reopen this script.
:failed
popd
pause
exit /b 1
