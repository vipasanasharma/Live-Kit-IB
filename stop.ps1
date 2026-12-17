[CmdletBinding()]
param()

$projectRoot = $PSScriptRoot
$runtimeDirectory = Join-Path $projectRoot ".runtime"

foreach ($name in @("web", "api", "agent")) {
    $pidFile = Join-Path $runtimeDirectory "$name.pid"
    if (-not (Test-Path $pidFile)) { continue }
    $processId = (Get-Content $pidFile -Raw).Trim()
    $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
    if ($process) {
        # Kill the whole tree: npm.cmd starts a separate node (Vite) process and
        # the agent's dev mode starts worker processes, which would otherwise be
        # left running and keep their ports open.
        & taskkill.exe /PID $processId /T /F 2>&1 | Out-Null
        Write-Host "Stopped $name." -ForegroundColor Green
    }
    Remove-Item -LiteralPath $pidFile -Force
}

if ((& docker ps --filter "name=^/livekit-dev$" --format "{{.Names}}" | Out-String).Trim() -eq "livekit-dev") {
    & docker stop livekit-dev | Out-Null
    Write-Host "Stopped LiveKit." -ForegroundColor Green
}
