# Puts the assistant into the Windows startup folder. With -Off it is taken out again.
param([switch]$Off)

$link = Join-Path ([Environment]::GetFolderPath('Startup')) 'Claude Assistent.lnk'
if ($Off) {
    if (Test-Path $link) { Remove-Item $link }
    "Autostart aus: $(-not (Test-Path $link))"
    exit
}
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
$shortcut.TargetPath = Join-Path $PSScriptRoot 'node_modules\electron\dist\electron.exe'
$shortcut.Arguments = "`"$PSScriptRoot`""
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Description = 'Schwebender Claude-Assistent'
$shortcut.Save()
"Autostart an: $(Test-Path $link)  $link"
