# Installs (or updates) Pane on a PC, with no "Windows protected your PC" prompt. In PowerShell:
#
#   irm https://hfang1012.github.io/Pane-Mac/install.ps1 | iex
#
# Why no prompt: Windows only asks about programs carrying the "downloaded from the internet" mark that browsers
# add. This doesn't add it, so Pane installed this way opens straight away. It goes in your own folder
# (%LOCALAPPDATA%\Programs\Pane), so nothing asks for an administrator either.
& {
  $ErrorActionPreference = 'Stop'
  $repo = if ($env:PANE_REPO) { $env:PANE_REPO } else { 'HFang1012/Pane-Mac' }
  $url = "https://github.com/$repo/releases/latest/download/Pane-Setup.exe"

  if ($env:OS -ne 'Windows_NT') { Write-Host 'Pane for Windows runs on a PC. On a Mac, use install.sh.'; return }
  if (-not [Environment]::Is64BitOperatingSystem -or [Environment]::OSVersion.Version.Major -lt 10) { Write-Host 'Pane needs 64-bit Windows 10 or 11.'; return }

  $setup = Join-Path $env:TEMP "Pane-Setup-$PID.exe"
  try {
    Write-Host 'Downloading Pane...'
    if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
      & curl.exe -fL --progress-bar $url -o $setup
      if ($LASTEXITCODE) { throw "The download didn't work. Check your connection and try again." }
    } else {
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      $ProgressPreference = 'SilentlyContinue' # its progress bar makes the download many times slower
      Invoke-WebRequest $url -OutFile $setup -UseBasicParsing
    }
    Write-Host 'Installing...'
    $run = Start-Process $setup -ArgumentList '--quiet', '--open' -PassThru
    $null = $run.Handle # without this, PowerShell forgets how it ended
    $run.WaitForExit() # not -Wait, which would wait for Pane to be closed too
    if ($run.ExitCode) { throw "Pane couldn't be installed. What went wrong is in $env:TEMP\Pane-Setup.log" }
    Write-Host 'Pane is installed and open. It is in the Start menu, and its icon is by the clock.'
  } catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
  } finally {
    Remove-Item $setup -ErrorAction SilentlyContinue
  }
}
