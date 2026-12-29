# Exercise the installed launcher, not a developer copy. Only the test install sees the fixture.
param([string]$App, [string]$Setup, [string]$Version)
$ErrorActionPreference = 'Stop'
$testRoot = Join-Path $env:TEMP ("Veil Upgrade " + [guid]::NewGuid())
$profileDir = (New-Item -ItemType Directory -Path "$testRoot\Veil" -Force).FullName
$origin = "http://127.0.0.1:48739"
function Wait-Veil($path, $property, $expected) {
    for ($attempt=0; $attempt -lt 100; $attempt++) {
        try {
            $value = Invoke-RestMethod "$origin/$path" -TimeoutSec 2
            if ($value.$property -eq $expected) { return }
            if ($value.state -eq 'failed') { throw 'Upgrade failed' }
        } catch {
            if ($_.Exception.Message -eq 'Upgrade failed') { throw }
        }
        Start-Sleep -Milliseconds 600
    }
    throw "Timed out waiting for $property = $expected"
}
$launcher = $null
try {
    'keep' | Set-Content "$profileDir\sentinel.txt"
    Copy-Item $Setup "$testRoot\fixture.exe"
    bun tools/sign-windows.ts "$testRoot\fixture.exe" "$testRoot\fixture.json" "$App\update.pub"
    if ($LASTEXITCODE) { throw 'Test signature failed' }
    $metadata = Get-Content "$App\package.json" -Raw | ConvertFrom-Json
    $metadata.version = '0.0.0'
    $metadata | ConvertTo-Json -Depth 10 | Set-Content -Encoding utf8NoBOM "$App\package.json"
    $source = Get-Content "$App\src\main.ts" -Raw
    $fixture = @'
const originalFetch = globalThis.fetch;
globalThis.fetch = (url, options) => {
  const file = url.endsWith("/windows.json") ? "fixture.json" :
    url.endsWith("/Veil-Setup.exe") ? "fixture.exe" : null;
  if (file) return Promise.resolve(new Response(Bun.file(process.env.LOCALAPPDATA + "/" + file)));
  return originalFetch(url,options);
};
'@
    ($fixture + [Environment]::NewLine + $source) | Set-Content -Encoding utf8NoBOM "$App\src\main.ts"
    $launcher = Start-Process -FilePath $env:ComSpec -ArgumentList '/d /c Veil.cmd' -WorkingDirectory $App -PassThru -NoNewWindow -Environment @{LOCALAPPDATA=$testRoot; GRU_OPEN_UI='0'}
    Wait-Veil 'api' 'version' '0.0.0'
    $device = Invoke-RestMethod "$origin/remote"
    if (!$device.deviceId -or $device.deviceName -notmatch '-Windows-.+') { throw 'Missing Windows identity' }
    Write-Host "Device identity source: $($device.deviceIdSource)"
    $headers = @{ Origin=$origin }
    Invoke-RestMethod "$origin/updates/prepare" -Method Post -Headers $headers -Body (@{tag="v$Version"}|ConvertTo-Json) -ContentType 'application/json'
    Wait-Veil 'updates/status' 'state' 'ready'
    $result = Invoke-RestMethod "$origin/updates/install" -Method Post -Headers $headers
    if ($result.state -ne 'installing') { throw 'Handoff failed' }
    Wait-Veil 'api' 'version' $Version
    if ((Invoke-RestMethod "$origin/remote").deviceId -ne $device.deviceId) { throw 'Device identity changed after restart' }
    if ((Get-Content "$profileDir\sentinel.txt") -ne 'keep') { throw 'Profile modified' }
    if ((Get-Content "$App\update.pub" -Raw).Trim() -ne (Get-Content tools/update.pub -Raw).Trim()) { throw 'Update key not restored' }
    Write-Host "Veil.cmd upgraded 0.0.0 to $Version, restarted, and preserved the profile."
} finally {
    if ($launcher -and !$launcher.HasExited) {
        $launcher.Kill($true)
        $launcher.WaitForExit()
    }
    Remove-Item -LiteralPath $testRoot -Recurse -Force
}
