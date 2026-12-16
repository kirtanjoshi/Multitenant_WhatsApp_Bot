param(
  [int]$Port = 9222,
  [switch]$Restart
)

$ErrorActionPreference = 'Stop'

function Test-LocalPortListening {
  param([int]$TargetPort)
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $async = $client.BeginConnect('127.0.0.1', $TargetPort, $null, $null)
    $connected = $async.AsyncWaitHandle.WaitOne(350, $false)
    if ($connected -and $client.Connected) {
      $client.EndConnect($async)
      return $true
    }
    return $false
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

$exePath = Join-Path $env:LOCALAPPDATA 'Programs\Antigravity IDE\Antigravity IDE.exe'
$hookScriptPath = (Resolve-Path (Join-Path $PSScriptRoot 'antigravity-hook.mjs')).Path
$hookScriptForward = $hookScriptPath -replace '\\', '/'

$isListening = Test-LocalPortListening -TargetPort $Port
$runningIde = Get-Process -ErrorAction SilentlyContinue | Where-Object {
  $_.ProcessName -like '*Antigravity*' -or $_.Path -eq $exePath
}

if ($isListening) {
  Write-Host "[OK] Antigravity CDP already listening on http://127.0.0.1:$Port" -ForegroundColor Green
} elseif ($runningIde -and -not $Restart) {
  Write-Warning "Antigravity IDE is already running without CDP on port $Port."
  Write-Warning 'Re-run with -Restart (.\scripts\start-antigravity-cdp.ps1 -Restart) or close all Antigravity IDE windows first.'
} elseif (-not (Test-Path $exePath)) {
  Write-Warning "Antigravity IDE executable not found at: $exePath"
  Write-Warning "Launch your Antigravity IDE manually with: --remote-debugging-port=$Port"
} else {
  if ($runningIde -and $Restart) {
    Write-Host 'Closing existing Antigravity IDE processes...' -ForegroundColor Cyan
    $runningIde | Stop-Process -Force -ErrorAction SilentlyContinue
    for ($i = 0; $i -lt 30; $i++) {
      $still = Get-Process -ErrorAction SilentlyContinue | Where-Object {
        $_.ProcessName -like '*Antigravity*' -or $_.Path -eq $exePath
      }
      if (-not $still) { break }
      Start-Sleep -Milliseconds 500
    }
    Start-Sleep -Seconds 1
  }
  Write-Host "Launching Antigravity IDE with CDP on 127.0.0.1:$Port..." -ForegroundColor Cyan
  Start-Process -FilePath $exePath -ArgumentList @(
    "--remote-debugging-port=$Port"
  )
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-LocalPortListening -TargetPort $Port) { $ready = $true; break }
  }
  if ($ready) {
    Write-Host "[OK] Antigravity IDE CDP listening on http://127.0.0.1:$Port" -ForegroundColor Green
  } else {
    Write-Warning "Launched $exePath, but port $Port is not listening yet."
  }
}

$hooksConfig = @{
  'whatsapp-bridge' = @{
    PreInvocation = @(
      @{
        type = 'command'
        command = "node `"$hookScriptForward`" pre-invocation"
        timeout = 10
      }
    )
    PreToolUse = @(
      @{
        matcher = '*'
        hooks = @(
          @{
            type = 'command'
            command = "node `"$hookScriptForward`" pre-tool"
            timeout = 130
          }
        )
      }
    )
    Stop = @(
      @{
        type = 'command'
        command = "node `"$hookScriptForward`" stop"
        timeout = 10
      }
    )
  }
}

$hooksPath = Join-Path $env:USERPROFILE '.gemini\config\hooks.json'
Write-Host ''
Write-Host "Configure $hooksPath with:" -ForegroundColor Yellow
Write-Host ($hooksConfig | ConvertTo-Json -Depth 8)
