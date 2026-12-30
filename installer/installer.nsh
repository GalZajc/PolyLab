; Asks once about an icon on the desktop. An update keeps the answer, and an icon that is already there stays as it is.
!define SETTINGS_KEY "Software\${APP_ID}"
!define DESKTOP_ICON "$DESKTOP\${SHORTCUT_NAME}.lnk"

!macro customInstall
  ReadRegStr $0 HKCU "${SETTINGS_KEY}" "DesktopIcon"
  ${if} $0 == ""
  ${andIfNot} ${FileExists} "${DESKTOP_ICON}"
    StrCpy $1 "Would you like a PolyLab icon on the desktop?"
    System::Call 'kernel32::GetUserDefaultUILanguage() i .r2'
    ${if} $2 == 1060
      StrCpy $1 "Želiš ikono PolyLab na namizju?"
    ${endif}
    WriteRegStr HKCU "${SETTINGS_KEY}" "DesktopIcon" "no"
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_SETFOREGROUND|MB_TOPMOST "$1" /SD IDNO IDNO noDesktopIcon
      CreateShortCut "${DESKTOP_ICON}" "$appExe" "" "$appExe" 0
      WinShell::SetLnkAUMI "${DESKTOP_ICON}" "${APP_ID}"
      WriteRegStr HKCU "${SETTINGS_KEY}" "DesktopIcon" "yes"
    noDesktopIcon:
  ${endif}
  ClearErrors
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    ReadRegStr $0 HKCU "${SETTINGS_KEY}" "DesktopIcon"
    ${if} $0 == "yes"
      Delete "${DESKTOP_ICON}"
    ${endif}
    DeleteRegKey HKCU "${SETTINGS_KEY}"
    ClearErrors
  ${endif}
!macroend
