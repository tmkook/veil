param([Parameter(Mandatory)][string]$Package)
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path $Package).Path
$version = (Get-Content "$source\package.json" -Raw | ConvertFrom-Json).version
if ("v$version" -ne $env:RELEASE_TAG -or $version -notmatch '^\d+\.\d+\.\d+$') { throw 'Version mismatch' }
$output = (New-Item -ItemType Directory -Force release-assets).FullName
$compiler = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
if (!(Test-Path $compiler)) {
    choco install innosetup --yes --no-progress
    if ($LASTEXITCODE) { throw 'Cannot install Inno Setup' }
}
& $compiler "/DVersion=$version" "/DVeilSource=$source" "/O$output" "$PSScriptRoot\Veil.iss"
if ($LASTEXITCODE) { throw 'Inno Setup compilation failed' }

$testDir = Join-Path $env:TEMP ("Veil Test " + [guid]::NewGuid())
function Invoke-Setup($exe, $extra) {
    $result = Start-Process -Wait -PassThru -FilePath $exe -ArgumentList "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART $extra"
    if ($result.ExitCode) { throw "Setup exited with $($result.ExitCode)" }
}
Invoke-Setup "$output\Veil-Setup.exe" "/DIR=`"$testDir`""
try {
    if (!(Test-Path "$testDir\Veil.cmd")) { throw 'Launcher missing' }
    bun tools/smoke.ts "$testDir"
    if ($LASTEXITCODE) { throw 'Installed app smoke test failed' }
    & "$PSScriptRoot\upgrade-test.ps1" -App $testDir -Setup "$output\Veil-Setup.exe" -Version $version
    bun tools/smoke.ts "$testDir"
    if ($LASTEXITCODE) { throw 'Updated app smoke test failed' }
} finally {
    Invoke-Setup "$testDir\unins000.exe" ''
}
if (Test-Path "$testDir\bun.exe") { throw 'Uninstall failed' }
$hash = (Get-FileHash -Algorithm SHA256 "$output\Veil-Setup.exe").Hash.ToLower()
"$hash  Veil-Setup.exe" | Out-File -Encoding ascii "$output\SHA256SUMS-windows.txt"
