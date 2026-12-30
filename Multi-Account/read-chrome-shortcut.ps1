# 2026-12-30 Dmitrii Fediuk https://github.com/dmitrii-fediuk
# 2026-12-30
# "Extract PowerShell shortcut reader from Multi-Account launcher.js":
# https://github.com/dmitry-ai/antigravity-addons/issues/102
param(
	[Parameter(Mandatory = $true)]
	[string]$ShortcutName,
	[string]$DesktopPath = ''
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
. (Join-Path (Split-Path -Parent $PSScriptRoot) 'Upgrade\shortcut.ps1')
if (-not $DesktopPath) {
	$DesktopPath = [Environment]::GetFolderPath('Desktop')
}
if (-not $DesktopPath) {
	$DesktopPath = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Shell Folders').Desktop
}
$p = Join-Path $DesktopPath ($ShortcutName + '.lnk')
$s = if (Test-Path -LiteralPath $p) { Read-UnicodeShortcut -ShortcutPath $p } else { [pscustomobject]@{TargetPath = ''; Arguments = ''} }
@{executable = $s.TargetPath; command = $s.Arguments} | ConvertTo-Json -Compress