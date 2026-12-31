# 1. Force the installer to display the Component/Checkbox selection page
!macro customHeader
  !define NTDDI_VERSION 0x06010000 ; Target Windows 7+
  ShowUninstDetails show

  # Declare custom sections at the top-level (so they are registered as components)
  # These are dummy sections that serve as checkboxes. The shortcuts are actually
  # created in customInstall after files are successfully copied.
  Section "Create Desktop Shortcut" SecDesktop
  SectionEnd

  Section "Create Start Menu Shortcut" SecStartMenu
  SectionEnd
!macroend

# 2. Inject the Components selection page into the page flow
!macro customPageAfterChangeDir
  # Updating and uninstalling delete the whole install folder, so never install next to other
  # files. The default check accepts any path with "Galleo" in it, like "D:\Galleo Photos".
  Function useOwnFolder
    Push $0
    Push $1
    ${IfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      FindFirst $0 $1 "$INSTDIR\*.*"
      ${DoWhile} $1 != ""
        ${If} $1 != "."
        ${AndIf} $1 != ".."
          StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
          ${ExitDo}
        ${EndIf}
        FindNext $0 $1
      ${Loop}
      FindClose $0
    ${EndIf}
    Pop $1
    Pop $0
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE useOwnFolder
  !define MUI_COMPONENTSPAGE_NODESC
  !insertmacro MUI_PAGE_COMPONENTS
!macroend

# 3. Configure section flags during initialization
!macro customInit
  # Make the main "install" section Checked (1) and Read-Only (16) -> flag 17
  # This prevents the user from unchecking the core application files.
  # We use the literal index 2 because the main section identifier is defined
  # after .onInit (where customInit runs) and is not yet available at compile time.
  SectionSetText 2 "Galleo Application (Required)"
  SectionSetFlags 2 17

  # A process that sits in the install folder would stop customRemoveFiles from renaming it
  SetOutPath $TEMP
!macroend

# 4. Create the shortcuts after files are successfully copied
!macro customInstall
  # In-app updates run silently and keep the shortcuts as the user left them
  # Create Desktop shortcut if checked
  SectionGetFlags ${SecDesktop} $R0
  IntOp $R0 $R0 & 1
  ${If} $R0 == 1
  ${AndIfNot} ${isUpdated}
    CreateShortCut "$DESKTOP\Galleo.lnk" "$INSTDIR\Galleo.exe"
  ${EndIf}

  # Create Start Menu shortcut if checked
  SectionGetFlags ${SecStartMenu} $R0
  IntOp $R0 $R0 & 1
  ${If} $R0 == 1
  ${AndIfNot} ${isUpdated}
    CreateDirectory "$SMPROGRAMS\Galleo"
    CreateShortCut "$SMPROGRAMS\Galleo\Galleo.lnk" "$INSTDIR\Galleo.exe"
  ${EndIf}
!macroend

# 5. Set the old version aside next to its folder. The default moves it into the temp folder, which
# copies all of it to the system drive when Galleo is installed on another one.
!macro customRemoveFiles
  SetOutPath $TEMP
  ${If} ${isUpdated}
    RMDir /r "$INSTDIR.old"
    ClearErrors
    Rename "$INSTDIR" "$INSTDIR.old"
    ${If} ${Errors}
      # Something still uses the folder: move file by file, and put everything back if one is busy
      CreateDirectory "$PLUGINSDIR\old-install"
      Push ""
      Call un.atomicRMDir
      Pop $R0
      ${If} $R0 != 0
        Push ""
        Call un.restoreFiles
        Pop $R0
        Abort `Can't replace "$INSTDIR".`
      ${EndIf}
    ${Else}
      RMDir /r "$INSTDIR.old"
    ${EndIf}
  ${EndIf}
  RMDir /r $INSTDIR
!macroend

# 6. Clean up the shortcuts and application data properly during uninstallation
!macro customUnInstall
  # Only delete data if the user is actually uninstalling (not auto-updating)
  ${IfNot} ${isUpdated}
    Delete "$DESKTOP\Galleo.lnk"
    Delete "$SMPROGRAMS\Galleo\Galleo.lnk"
    RMDir "$SMPROGRAMS\Galleo"
    RMDir /r "$APPDATA\Galleo"
    RMDir /r "$LOCALAPPDATA\galleo-updater"
  ${EndIf}
!macroend
