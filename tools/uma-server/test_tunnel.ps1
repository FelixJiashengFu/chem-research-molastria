# Windows PowerShell 5.1: powershell -NoProfile -ExecutionPolicy Bypass -File tools\uma-server\test_tunnel.ps1
# Run only the supervisor function. No real connector, login, model process, port or network request.
$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'start.ps1'), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw $errors[0] }
$fn = $ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Watch-MolAstriaTunnel'}, $true)
if (-not $fn) { throw 'Tunnel supervisor missing.' }
$body = $fn.Body.Extent.Text
$body = $body.Substring(1, $body.Length - 2)
$name = 'mock-' + [guid]::NewGuid().ToString('N')
$folder = Join-Path ([IO.Path]::GetTempPath()) $name
[void](New-Item -ItemType Directory -Path $folder)
$exe = Join-Path $folder "$name.exe"
$marker = Join-Path $folder 'starts.txt'
$source = @'
using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
public class MockTunnel {
    public static int Main(string[] args) {
        if (args[0] == "foreground") { Thread.Sleep(9000); return 0; }
        string file = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "starts.txt");
        bool first = !File.Exists(file);
        File.AppendAllText(file, Process.GetCurrentProcess().Id + "\n");
        Console.Error.WriteLine("fake connector");
        if (first) return 23;
        Thread.Sleep(30000);
        return 0;
    }
}
'@
function Test-Supervision {
  $stop = [Threading.ManualResetEvent]::new($false)
  $watch = [PowerShell]::Create()
  [void]$watch.AddScript($body).AddArgument($exe).AddArgument($name).AddArgument($folder).AddArgument($true).AddArgument($stop)
  $pending = $watch.BeginInvoke()
  try {
    if ($external) { Start-Sleep -Seconds 2 } else { & $exe foreground }
  } finally {
    [void]$stop.Set()
    try {
      [void]$watch.EndInvoke($pending)
      if ($watch.HadErrors) { throw $watch.Streams.Error[0] }
    } finally { $watch.Dispose(); $stop.Dispose() }
  }
}
$external = $null
try {
  Add-Type -TypeDefinition $source -OutputAssembly $exe -OutputType ConsoleApplication
  Test-Supervision
  $starts = @(Get-Content -LiteralPath $marker)
  if ($starts.Count -ne 2) { throw 'Expected one exit and one replacement during foreground work.' }
  if (Get-Process -Name $name -ErrorAction SilentlyContinue) { throw 'Owned connector was not stopped.' }
  if (-not (Select-String -Path (Join-Path $folder 'keepalive.log') -SimpleMatch 'retrying in 5 s.')) { throw 'Missing retry log.' }
  if (-not (Select-String -Path (Join-Path $folder 'cloudflared.err.log') -SimpleMatch 'fake connector')) { throw 'Missing local stderr.' }
  $external = Start-Process -FilePath $exe -ArgumentList 'tunnel', 'run', $name -WindowStyle Hidden -PassThru
  Test-Supervision
  if ($external.HasExited -or @(Get-Content -LiteralPath $marker).Count -ne 3) { throw 'External connector duplicated or stopped.' }
  Write-Host 'OK: reconnect during foreground work, retry delay, local logs, cleanup, external connector preserved.'
} finally {
  if ($external) {
    if (-not $external.HasExited) { $external.Kill(); [void]$external.WaitForExit(3000) }
    $external.Dispose()
  }
  foreach ($file in @($exe, $marker, (Join-Path $folder 'keepalive.log'), (Join-Path $folder 'cloudflared.out.log'), (Join-Path $folder 'cloudflared.err.log'))) {
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
  }
  [IO.Directory]::Delete($folder)
}
