<# Prepare the NSIS helper and artwork using the same Node entry as electron-builder. #>
[CmdletBinding()]
param([string]$OutputDirectory, [switch]$TestProgress, [switch]$CompileProgressOnly)
$ErrorActionPreference = 'Stop'
$arguments = @()
if ($OutputDirectory) { $arguments += @('--output', $OutputDirectory) }
if ($TestProgress) { $arguments += '--test-progress' }
if ($CompileProgressOnly) { $arguments += '--compile-progress-only' }
& node (Join-Path $PSScriptRoot 'prepare-windows-installer.mjs') @arguments
if ($LASTEXITCODE -ne 0) { throw "Windows installer preparation failed (exit $LASTEXITCODE)." }
