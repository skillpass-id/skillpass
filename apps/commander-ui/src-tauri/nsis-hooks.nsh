!macro NSIS_HOOK_POSTINSTALL
  Delete "$INSTDIR\filepass-commander-tauri.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SkillPass Space" '"$INSTDIR\${MAINBINARYNAME}.exe" --autostart'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\filepass-commander-tauri.exe"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SkillPass Space"
!macroend
