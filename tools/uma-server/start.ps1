# Starts the MolAstria online models and their Cloudflare Tunnel. Closing this window (or Ctrl+C) takes both
# offline; the site then shows "the owner's GPU is offline". Do not run it as administrator: the service needs no
# rights beyond reading its secret and model files and writing its result cache in this folder.
#   powershell -ExecutionPolicy Bypass -File tools\uma-server\start.ps1 -Python D:\ChemDraw\uma-env\Scripts\python.exe [-MacePython D:\ChemDraw\mace-env\Scripts\python.exe] [-AimnetPython D:\ChemDraw\aimnet-env\Scripts\python.exe] [-MolnextrPython D:\ChemDraw\molnextr-env\Scripts\python.exe] [-DecimerPython D:\ChemDraw\decimer-env\Scripts\python.exe] [-Xtb C:\path\to\xtb.exe] [-Psi4Python D:\ChemDraw\psi4-env\python.exe] [-DbcataPython D:\ChemDraw\DBCata\.venv\Scripts\python.exe -DbcataDir D:\ChemDraw\DBCata]
# For the Materials Lab add -MaterialsPython <path to isolated python.exe> [-MaceMpModel <local checkpoint>].
# -KeepAlive starts the service again when it stops by itself (a crash, a driver reset) and the tunnel when it has
# gone; restarts are written to keepalive.log in this folder. autostart.ps1 uses it to start the models at sign-in.
param(
  [string]$Python = $env:MOLASTRIA_UMA_PYTHON,       # fairchem (UMA, eSEN, AllScAIP), TorchANI, rdkit
  [string]$MacePython = $env:MOLASTRIA_MACE_PYTHON,  # mace-torch, rdkit; without it the MACE models stay off
  [string]$AimnetPython = $env:MOLASTRIA_AIMNET_PYTHON,  # aimnet (AIMNet2); without it AIMNet2 stays off
  [string]$MolnextrPython = $env:MOLASTRIA_MOLNEXTR_PYTHON,  # MolNexTR (structure images -> SMILES); without it that lane stays off
  [string]$DecimerPython = $env:MOLASTRIA_DECIMER_PYTHON,    # DECIMER (TensorFlow: crops and whole pages -> SMILES); without it that lane stays off
  [string]$Xtb = $env:MOLASTRIA_XTB,                 # xtb.exe; without it server.py looks in the -Python environment and on PATH
  [string]$XtbPython = $env:MOLASTRIA_XTB_PYTHON,    # python.exe of a conda env with libxtb for the persistent xTB worker
  [string]$Psi4Python = $env:MOLASTRIA_PSI4_PYTHON,  # python.exe of a conda env with psi4 + quacc; without it quacc-psi4 stays off
  [string]$DbcataPython = $env:MOLASTRIA_DBCATA_PYTHON,  # python.exe of DBCata's own venv (GPL-3.0, a separate process); without it DBCata stays off
  [string]$DbcataDir = $env:MOLASTRIA_DBCATA_DIR,        # the DBCata checkout with checkpoints\
  [string]$Tunnel = 'molastria-uma',
  [switch]$KeepAlive,
  [string]$MaterialsPython = $env:MOLASTRIA_MATERIALS_PYTHON, # periodic CHGNet, MACE-MP small and ASE EMT
  [string]$MaceMpModel = $env:MOLASTRIA_MACE_MP_MODEL        # trusted local MACE-MP small checkpoint
)
if (-not $Python) { Write-Error 'Pass -Python (the python.exe of the environment with fairchem-core and rdkit) or set MOLASTRIA_UMA_PYTHON.'; exit 2 }
if (-not (Test-Path (Join-Path $PSScriptRoot 'secret.local'))) { Write-Error 'No secret yet: run  node tools/uma-server/new-secret.mjs  first.'; exit 2 }
# A window opened before cloudflared was installed does not have it on PATH yet; try the installer's folders too.
$cloudflared = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
if (-not $cloudflared) { $cloudflared = @("${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1 }
if (-not $cloudflared) { Write-Error 'cloudflared is not installed: winget install --id Cloudflare.cloudflared'; exit 2 }
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($isAdmin) { Write-Warning 'This window runs as administrator. Start it from a normal window instead.'; exit 2 }
function Test-Port {
  $probe = New-Object Net.Sockets.TcpClient
  try { $probe.Connect('127.0.0.1', 8765); $true } catch { $false } finally { $probe.Close() }
}
# PreprintRadar (the owner's tray app, D:\ChemDraw\PreprintRadar) also starts on 8765 and moves to the next free port
# only when 8765 is taken. When it started first at sign-in it held 8765, this script took that for the model service
# and stopped, and the models stayed offline (found 2026-12-12). So: ask it to quit through its own /api/quit and start
# it again with --port=8766. Anything else on 8765 is left alone.
function Move-Radar {
  try { $ping = Invoke-RestMethod -Uri 'http://127.0.0.1:8765/api/ping' -TimeoutSec 2 } catch { return $false }
  if ($ping.app -ne 'PreprintRadar') { return $false }
  $owner = (Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess
  $exe = if ($owner) { (Get-Process -Id $owner -ErrorAction SilentlyContinue).Path }
  try { Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8765/api/quit' -Headers @{ 'X-Radar' = '1' } -TimeoutSec 5 | Out-Null } catch { }
  for ($i = 0; $i -lt 20 -and (Test-Port); $i++) { Start-Sleep -Milliseconds 500 }
  if (Test-Port) { Write-Warning 'PreprintRadar holds port 8765 and did not quit; close it from its tray icon and start this again.'; return $false }
  # only the packaged app is started again (a development copy under deno is the developer's to restart)
  if ($exe -and (Split-Path $exe -Leaf) -eq 'PreprintRadar.exe') { Start-Process $exe -ArgumentList '--background', '--port=8766' -WindowStyle Hidden }
  Write-Host 'PreprintRadar was on port 8765; it now runs on 8766.'
  return $true
}
# One copy only: a second service cannot take the port, and a second tunnel would only add a connection to the same
# place. This is what happens when the models start at sign-in and the script is then run by hand.
if (Test-Port) { [void](Move-Radar) }
if (Test-Port) { Write-Host 'The model service is already running on this computer (port 8765 answers). Nothing to start.'; exit 0 }

# The model files are already on this computer: no calls to Hugging Face while serving (download new models by hand).
$env:HF_HUB_OFFLINE = '1'
$extra = @()
if ($MacePython) { $extra = @('--mace-python', $MacePython) } else { Write-Warning 'No -MacePython: the MACE models stay off.' }
if ($AimnetPython) { $extra += @('--aimnet-python', $AimnetPython) }
if ($MolnextrPython) { $extra += @('--molnextr-python', $MolnextrPython) }
if ($DecimerPython) { $extra += @('--decimer-python', $DecimerPython) }
if ($Xtb) { $extra += @('--xtb', $Xtb) }
if ($XtbPython) { $extra += @('--xtb-python', $XtbPython) }
if ($Psi4Python) { $extra += @('--psi4-python', $Psi4Python) }
if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'low-memory.local')) { $extra += @('--low-memory') }
if ($MaterialsPython) { $extra += @('--materials-python', $MaterialsPython) }
if ($MaceMpModel) { $extra += @('--mace-mp-model', $MaceMpModel) }
if ($DbcataPython -and $DbcataDir) { $extra += @('--dbcata-python', $DbcataPython, '--dbcata-dir', $DbcataDir) }
elseif ($DbcataPython -or $DbcataDir) { Write-Warning 'DBCata needs both -DbcataPython and -DbcataDir; it stays off.' }

# Run in a separate, in-process PowerShell runspace. A foreground Python server can stay
# alive for weeks, so checking the tunnel only between Python launches misses outages.
function Watch-MolAstriaTunnel {
  param($Exe, $Name, $Folder, $Restart, $Stop)
  function Write-TunnelNote([string]$Message) {
    $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  Tunnel: $Message"
    Add-Content -LiteralPath (Join-Path $Folder 'keepalive.log') -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
  }
  $outLog = Join-Path $Folder 'cloudflared.out.log'
  $errLog = Join-Path $Folder 'cloudflared.err.log'
  $filter = "Name = '" + ([IO.Path]::GetFileName($Exe) -replace "'", "''") + "'"
  $pattern = '\btunnel\s+.*\brun\s+"?' + [regex]::Escape($Name) + '"?\s*$'
  $delay = 5
  $owned = $null
  try {
    while (-not $Stop.WaitOne(0)) {
      # Respect an independently started connector for this named tunnel. Never stop it,
      # nor include its command line or any credentials in the supervisor log.
      $other = Get-CimInstance Win32_Process -Filter $filter -OperationTimeoutSec 5 -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match $pattern } | Select-Object -First 1 -ExpandProperty ProcessId
      if ($other) {
        if (-not $Restart -or $Stop.WaitOne(10000)) { break }
        continue
      }
      if ($Stop.WaitOne(0)) { break }
      $start = Get-Date
      try {
        $owned = Start-Process -FilePath $Exe -ArgumentList 'tunnel', '--loglevel', 'error', 'run', ('"' + $Name + '"') -WindowStyle Hidden -PassThru -RedirectStandardOutput $outLog -RedirectStandardError $errLog -ErrorAction Stop
        Write-TunnelNote "started process $($owned.Id)."
        while (-not $owned.HasExited) { if ($Stop.WaitOne(1000)) { return } }
        Write-TunnelNote "process $($owned.Id) exited with code $($owned.ExitCode)."
        $owned.Dispose()
        $owned = $null
      } catch {
        if ($owned) { throw }  # a live process must be cleaned up, never launch a second one
        Write-TunnelNote 'launch failed. Check cloudflared and the local log folder.'
      }
      if (-not $Restart) { break }
      if (((Get-Date) - $start).TotalSeconds -ge 120) { $delay = 5 }
      Write-TunnelNote "retrying in $delay s."
      if ($Stop.WaitOne($delay * 1000)) { break }
      $delay = [Math]::Min(120, $delay * 2)
    }
  } finally {
    if ($owned) {
      try { if (-not $owned.HasExited) { $owned.Kill(); [void]$owned.WaitForExit(3000) } }
      catch [InvalidOperationException] { }  # exited during shutdown
      finally { $owned.Dispose() }
    }
  }
}
function Write-Note([string]$Text) {
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $Text"
  Write-Host $line
  if ($KeepAlive) { Add-Content -Path (Join-Path $PSScriptRoot 'keepalive.log') -Value $line -Encoding UTF8 }
}

if ($Tunnel -notmatch '^[a-zA-Z0-9][a-zA-Z0-9_. -]*$') { throw 'Pass a named Cloudflare tunnel or its UUID.' }
# Serialize simultaneous launches, including the interval before Python binds its local port.
$lease = [Threading.Mutex]::new($false, 'Local\MolAstria-UMA-8765')
try { $locked = $lease.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
if (-not $locked) { $lease.Dispose(); Write-Host 'The model launcher is already active.'; exit 0 }
$stop = [Threading.ManualResetEvent]::new($false)
$watch = [PowerShell]::Create()
$pending = $null
$quick = 0  # how many times in a row the service stopped within two minutes of starting
try {
  [void]$watch.AddScript(${function:Watch-MolAstriaTunnel}.ToString()).AddArgument($cloudflared).AddArgument($Tunnel).AddArgument($PSScriptRoot).AddArgument([bool]$KeepAlive).AddArgument($stop)
  $pending = $watch.BeginInvoke()
  Write-Host 'Starting the tunnel and model service. Close this window to stop both.'
  if ($KeepAlive) { Write-Note 'Started with -KeepAlive.' }
  while ($true) {
    # after a crash PreprintRadar may have started meanwhile and taken the port
    if ($KeepAlive -and (Test-Port) -and (Move-Radar)) { Write-Note 'PreprintRadar had taken port 8765; moved it to 8766.' }
    $began = Get-Date
    # UTF-8 mode: on a Chinese-locale Windows, fairchem otherwise reads its own data files as GBK and fails.
    & $Python -X utf8 -u (Join-Path $PSScriptRoot 'server.py') @extra
    $code = $LASTEXITCODE
    if (-not $KeepAlive) { break }
    $ran = [int]((Get-Date) - $began).TotalSeconds
    if ($ran -lt 120) { $quick++ } else { $quick = 0 }
    # Something that fails at once every time (a missing package, a broken driver) is not fixed by trying again.
    if ($quick -ge 5) { Write-Note "The model service stopped five times in a row within two minutes (last exit code $code). Giving up; fix the cause and start it again."; break }
    $wait = @(5, 15, 30, 60, 120)[[Math]::Min($quick, 4)]
    Write-Note "The model service stopped after $ran s (exit code $code). Starting it again in $wait s."
    Start-Sleep -Seconds $wait
  }
} finally {
  [void]$stop.Set()
  try { if ($pending) { [void]$watch.EndInvoke($pending) } } finally {
    $watch.Dispose()
    $stop.Dispose()
    $lease.ReleaseMutex()
    $lease.Dispose()
  }
  Write-Host 'Model service and tunnel stopped.'
}
