!macro NSIS_HOOK_POSTINSTALL
  Delete "$INSTDIR\filepass-commander-tauri.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SkillPass Space" '"$INSTDIR\${MAINBINARYNAME}.exe" --autostart'
  WriteRegStr HKCU "Software\Classes\space.skillpass.desktop" "" "URL:SkillPass Space Protocol"
  WriteRegStr HKCU "Software\Classes\space.skillpass.desktop" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\space.skillpass.desktop\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\*\shell\SkillPassCopyPass" "" "Küldés CopyPass-be (SkillPass Space)"
  WriteRegStr HKCU "Software\Classes\*\shell\SkillPassCopyPass" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe"
  WriteRegStr HKCU "Software\Classes\*\shell\SkillPassCopyPass\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --copypass "%1"'
  WriteRegStr HKCU "Software\Classes\Directory\shell\SkillPassCopyPass" "" "Küldés CopyPass-be (SkillPass Space)"
  WriteRegStr HKCU "Software\Classes\Directory\shell\SkillPassCopyPass" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe"
  WriteRegStr HKCU "Software\Classes\Directory\shell\SkillPassCopyPass\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --copypass "%1"'
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\SkillPassCopyPass" "" "CopyPass célmappa beállítása (SkillPass Space)"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\SkillPassCopyPass" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\SkillPassCopyPass\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --copypass-dest "%V"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\filepass-commander-tauri.exe"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SkillPass Space"
  DeleteRegKey HKCU "Software\Classes\space.skillpass.desktop"
  DeleteRegKey HKCU "Software\Classes\*\shell\SkillPassCopyPass"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\SkillPassCopyPass"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\SkillPassCopyPass"
!macroend
