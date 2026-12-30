# Run only on a disposable hosted worker. Never change a developer's installation.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'The installation test needs a disposable Windows runner'
}
function Invoke-InstallerTestProcess {
    param([string]$Executable, [string]$Arguments)
    $process = Start-Process -FilePath $Executable -ArgumentList $Arguments -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw "$Executable returned $($process.ExitCode)" }
}
$name = 'Veil-Windows-x64.exe'
$root = Join-Path $env:RUNNER_TEMP ([Guid]::NewGuid().ToString())
$install = Join-Path $root 'Veil'
$env:VEIL_DATA_DIR = Join-Path $root 'profile'
Invoke-InstallerTestProcess (Join-Path 'dist' $name) "/S /D=$install"
$exe = Join-Path $install 'veil.exe'
if (!(Test-Path $exe -PathType Leaf)) { throw 'Veil was not installed at the test location' }
try {
    $notices = Get-Item (Join-Path $install 'licenses/ThirdParty.txt')
    if ($notices.Length -eq 0) { throw 'Third-party notices missing' }
    if (!(Test-Path (Join-Path $env:VEIL_DATA_DIR "engines") -PathType Container)) {
        throw "Installer did not run the application verification"
    }
    $originalRoot = $env:VEIL_DATA_DIR
    try {
        $env:VEIL_DATA_DIR = $exe
        $probe = Start-Process -FilePath $exe -ArgumentList "--verify-install" -PassThru -Wait
        if ($probe.ExitCode -ne 21) { throw "Expected storage error 21, got $($probe.ExitCode)" }
    } finally {
        $env:VEIL_DATA_DIR = $originalRoot
    }
    Invoke-InstallerTestProcess $exe '--smoke-test'
} finally {
    Invoke-InstallerTestProcess (Join-Path $install 'uninstall.exe') '/S'
}
if (Test-Path $exe) { throw 'The application was not removed' }
