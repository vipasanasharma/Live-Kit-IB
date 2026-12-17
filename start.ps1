[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$projectRoot = $PSScriptRoot
$runtimeDirectory = Join-Path $projectRoot ".runtime"
New-Item -ItemType Directory -Force -Path $runtimeDirectory | Out-Null

function Test-PythonCommand {
    param(
        [Parameter(Mandatory)] [string] $PythonPath,
        [Parameter(Mandatory)] [string] $Code
    )

    try {
        $process = Start-Process -FilePath $PythonPath -ArgumentList @("-c", "`"$Code`"") -WindowStyle Hidden -Wait -PassThru
        return $process.ExitCode -eq 0
    } catch {
        return $false
    }
}

function Get-ManagedPython {
    $pythonPath = Join-Path $projectRoot "venv\Scripts\python.exe"
    if (-not (Test-Path $pythonPath)) {
        throw "The virtual environment was not found at venv\Scripts\python.exe. Create it with: python -m venv venv"
    }
    if (-not (Test-PythonCommand -PythonPath $pythonPath -Code "import dotenv, fastapi, uvicorn, livekit.agents; from livekit.plugins import deepgram, groq, silero")) {
        throw "The venv cannot import the required packages. Run: .\venv\Scripts\python.exe -m pip install -r requirements.txt"
    }
    return $pythonPath
}

function Test-ManagedProcessRunning {
    param([Parameter(Mandatory)] [string] $Name)

    $pidFile = Join-Path $runtimeDirectory "$Name.pid"
    if (-not (Test-Path $pidFile)) { return $false }
    $existingId = (Get-Content $pidFile -Raw).Trim()
    return [bool]($existingId -and (Get-Process -Id $existingId -ErrorAction SilentlyContinue))
}

function Assert-PortFree {
    param(
        [Parameter(Mandatory)] [int] $Port,
        [Parameter(Mandatory)] [string] $Purpose
    )

    $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($listener) {
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)" -ErrorAction SilentlyContinue
        $description = if ($owner) { "$($owner.Name) (PID $($owner.ProcessId)): $($owner.CommandLine)" } else { "PID $($listener.OwningProcess)" }
        throw "Port $Port, needed for $Purpose, is already in use by $description`nStop that process (it may belong to another project) and run this again."
    }
}

function Wait-ForApi {
    for ($attempt = 1; $attempt -le 30; $attempt++) {
        try {
            $response = Invoke-WebRequest -Uri "http://127.0.0.1:8000/api/session" -UseBasicParsing -TimeoutSec 1
            if ($response.StatusCode -eq 200) { return }
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }

    $apiErrorLog = Join-Path $runtimeDirectory "api.err.log"
    $details = if (Test-Path $apiErrorLog) { Get-Content $apiErrorLog -Raw } else { "No API log was created." }
    throw "The FastAPI service did not become ready. Check .env.local and the following log: $apiErrorLog`n$details"
}

function Wait-ForAgent {
    $logs = @((Join-Path $runtimeDirectory "agent.err.log"), (Join-Path $runtimeDirectory "agent.out.log"))
    for ($attempt = 1; $attempt -le 60; $attempt++) {
        foreach ($log in $logs) {
            if ((Test-Path $log) -and (Select-String -Path $log -Pattern "registered worker" -Quiet)) { return }
        }
        if (-not (Test-ManagedProcessRunning -Name "agent")) { break }
        Start-Sleep -Milliseconds 500
    }
    throw "The voice agent did not register with LiveKit. Check $($logs[0])"
}

function Start-ManagedProcess {
    param(
        [Parameter(Mandatory)] [string] $Name,
        [Parameter(Mandatory)] [string] $FilePath,
        [Parameter(Mandatory)] [string[]] $ArgumentList,
        [Parameter(Mandatory)] [string] $WorkingDirectory,
        [int] $Port = 0
    )

    $pidFile = Join-Path $runtimeDirectory "$Name.pid"
    if (Test-ManagedProcessRunning -Name $Name) {
        Write-Host "$Name is already running." -ForegroundColor DarkGray
        return
    }
    if (Test-Path $pidFile) { Remove-Item -LiteralPath $pidFile -Force }
    if ($Port) { Assert-PortFree -Port $Port -Purpose $Name }

    $process = Start-Process -FilePath $FilePath -ArgumentList $ArgumentList -WorkingDirectory $WorkingDirectory -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runtimeDirectory "$Name.out.log") -RedirectStandardError (Join-Path $runtimeDirectory "$Name.err.log") -PassThru
    Set-Content -Path $pidFile -Value $process.Id
    Write-Host "Started $Name (PID $($process.Id))." -ForegroundColor Green
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker Desktop is required to run LiveKit. Start Docker Desktop and run this command again."
}

$dockerStatus = & docker info 2>$null
if ($LASTEXITCODE -ne 0) {
    throw "Docker Desktop is not running. Start it and run this command again."
}

# LiveKit (local dev server in Docker on ports 7880-7882).
$portOwner = (& docker ps --filter "publish=7880" --format "{{.Names}}" | Out-String).Trim()
if ($portOwner -and $portOwner -ne "livekit-dev") {
    throw "Port 7880 is already used by the Docker container '$portOwner' (probably another project), which has different API keys.`nStop it with: docker stop $portOwner"
}
if ($portOwner -eq "livekit-dev") {
    Write-Host "LiveKit is already available." -ForegroundColor DarkGray
} else {
    # A livekit-dev container that exists but does not publish 7880 is unusable
    # (for example it was started while another server held the port). It keeps
    # no state in --dev mode, so recreate it.
    $existing = (& docker ps -a --filter "name=^/livekit-dev$" --format "{{.Names}}" | Out-String).Trim()
    if ($existing -eq "livekit-dev") { & docker rm -f livekit-dev | Out-Null }
    Assert-PortFree -Port 7880 -Purpose "LiveKit"
    Write-Host "Starting LiveKit..." -ForegroundColor Cyan
    & docker run -d --name livekit-dev -p 7880:7880 -p 7881:7881 -p 7882:7882/udp livekit/livekit-server --dev --bind 0.0.0.0 --node-ip 127.0.0.1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Could not start the LiveKit container. See the Docker error above." }
}

$pythonPath = Get-ManagedPython
$frontendRoot = Join-Path $projectRoot "frontend"
if (-not (Test-Path (Join-Path $frontendRoot "node_modules"))) {
    throw "Frontend packages are missing. Run npm install once from the frontend directory."
}

Write-Host "Checking credentials..." -ForegroundColor Cyan
& $pythonPath -W ignore (Join-Path $projectRoot "check_setup.py")
if ($LASTEXITCODE -ne 0) {
    throw "Fix the problems above in .env.local, then run this command again."
}

Start-ManagedProcess -Name "agent" -FilePath $pythonPath -ArgumentList @("agent.py", "start") -WorkingDirectory $projectRoot
Start-ManagedProcess -Name "api" -FilePath $pythonPath -ArgumentList @("-m", "uvicorn", "app:app", "--host", "127.0.0.1", "--port", "8000") -WorkingDirectory $projectRoot -Port 8000
Wait-ForApi
Wait-ForAgent
Start-ManagedProcess -Name "web" -FilePath "npm.cmd" -ArgumentList @("run", "dev", "--", "--host", "127.0.0.1", "--port", "5173", "--strictPort") -WorkingDirectory $frontendRoot -Port 5173

Write-Host "`nPitchroom is starting at http://127.0.0.1:5173" -ForegroundColor Cyan
Write-Host "Run .\stop.ps1 when you are done." -ForegroundColor DarkGray
