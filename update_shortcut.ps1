$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut("C:\Users\ADMIN MHYK\Desktop\AirKitchen Report Maker.lnk")
$Shortcut.TargetPath = "c:\Users\ADMIN MHYK\Desktop\AirKitchen Proj - Report Maker\AirKitchen Proj - Report Maker\run_app.bat"
$Shortcut.WorkingDirectory = "c:\Users\ADMIN MHYK\Desktop\AirKitchen Proj - Report Maker\AirKitchen Proj - Report Maker"
$Shortcut.IconLocation = "c:\Users\ADMIN MHYK\Desktop\AirKitchen Proj - Report Maker\AirKitchen Proj - Report Maker\images\AirKitchen.ico"
$Shortcut.Description = "AirKitchen Report Maker"
$Shortcut.Save()
Write-Output "Shortcut created and updated successfully at C:\Users\ADMIN MHYK\Desktop\AirKitchen Report Maker.lnk"
