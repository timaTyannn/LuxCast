; LuxCast's additions to Tauri's NSIS installer (tauri.conf.json bundle.windows.nsis.installerHooks).

; Uninstalling: «start with Windows» goes with the app, and with «Delete the application data» ticked
; the settings, the list of recent results and the logs go too (%APPDATA%\LuxCast), and so does the
; unpacked PDFium (%LOCALAPPDATA%\LuxCast). An update keeps them.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "LuxCast"
    ${If} $DeleteAppDataCheckboxState = 1
      RMDir /r "$APPDATA\LuxCast"
      RMDir /r "$LOCALAPPDATA\LuxCast"
    ${EndIf}
  ${EndIf}
!macroend
