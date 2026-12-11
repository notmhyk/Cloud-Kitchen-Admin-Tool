$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$ShortcutPath = Join-Path $DesktopDir "CloudKitchen Admin Tool.lnk"

$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = Join-Path $ProjectDir "run_app.bat"
$Shortcut.WorkingDirectory = $ProjectDir
$Shortcut.IconLocation = Join-Path $ProjectDir "images\CloudKitchen.ico"
$Shortcut.Description = "CloudKitchen Admin Tool"
$Shortcut.Save()
Write-Output "Shortcut created and updated successfully at $ShortcutPath"
