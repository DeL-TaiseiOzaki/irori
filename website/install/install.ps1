# Installs irori on Windows 11 (x64), in PowerShell:
#   irm https://irori-ai.com/install.ps1 | iex
# The website build (website/install.ts) fills in the published release this names. The
# installer is the one the download page offers, and runs only if its SHA-256 matches.
# Runs in a block of its own, and never calls exit: under iex that would close the window.
& {
  $ErrorActionPreference = 'Stop'
  # Windows PowerShell redraws its progress bar for every block, which slows a large download.
  $ProgressPreference = 'SilentlyContinue'

  $version = '@VERSION@'
  $size = '@SIZE@'
  $url = '@URL@'
  $sha256 = '@SHA256@'

  if ($env:OS -ne 'Windows_NT') {
    throw 'irori: This installer is for Windows. On a Mac, run in Terminal: curl -fsSL https://irori-ai.com/install.sh | sh'
  }
  # PROCESSOR_ARCHITEW6432 is set only in a 32-bit PowerShell, and names the real processor.
  $processor = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  if ($processor -ne 'AMD64') { throw "irori: irori needs 64-bit Windows on an x64 processor, not $processor." }

  $root = Join-Path $env:LOCALAPPDATA 'irori'
  # The installer closes a running irori without asking, so do not start it over one.
  $running = Get-Process -Name irori -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase) }
  if ($running) { throw 'irori: irori is running. Quit it, then run this command again.' }

  $work = Join-Path ([IO.Path]::GetTempPath()) ('irori-install-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    $setup = Join-Path $work "irori-$version-Setup.exe"
    Write-Host "Downloading irori $version ($size)"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $setup
    if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $sha256) {
      throw 'irori: The download does not match the published SHA-256. Nothing was installed.'
    }

    Write-Host 'Installing'
    try {
      $process = Start-Process -FilePath $setup -ArgumentList '--silent' -PassThru
    } catch {
      throw "irori: Windows did not start the installer: $($_.Exception.Message) If Smart App Control is on, it blocks apps without a distribution signature, and irori has none yet."
    }
    # Reading the handle now is what lets ExitCode be read later. Start-Process -Wait would
    # also wait for every process the installer leaves behind.
    $null = $process.Handle
    $process.WaitForExit()
    if ($process.ExitCode -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $root "app-$version\irori.exe"))) {
      throw "irori: The installer did not finish (exit code $($process.ExitCode))."
    }
  } finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }

  Write-Host "Installed irori $version. It is in the Start menu."
  # As the Start menu shortcut does.
  Start-Process -FilePath (Join-Path $root 'Update.exe') -ArgumentList '--processStart', 'irori.exe'
}
