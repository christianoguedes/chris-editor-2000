; Windows installer additions (electron-builder `nsis.include`).
;
; The installer is "assisted" (oneClick: false) but kept to the fewest pages:
;   1. Opções: a checkbox, checked by default,
;      "Associar arquivos .chris ao chris-editor-2000";
;   2. progress; 3. finish (with "run the app").
; It always installs for the current user only (no admin): the "for all users
; or only me?" page is skipped (customInstallMode) and the folder cannot be
; changed (allowToChangeInstallationDirectory is off).
;
; The association is written here, not with electron-builder's
; `fileAssociations` (that one always registers, and only for per-machine
; installs): HKCU\Software\Classes\.chris -> ProgID chris-editor-2000.project,
; with the document icon (resources\file-icon.ico, from build/file-icon.ico)
; and "open" running the app with the file. The uninstaller removes it.
; Silent installs (/S) associate (the checkbox default).
;
; This file must stay UTF-8 *with BOM*: makensis reads files without a BOM in
; the system code page, which would garble the accents.

!include LogicLib.nsh

!define CHRIS_EXT ".chris"
!define CHRIS_PROGID "chris-editor-2000.project"

; Removes the association, if it is ours. Used on uninstall and when the box is unchecked.
!macro chrisRemoveAssociation
  Push $0
  ReadRegStr $0 HKCU "Software\Classes\${CHRIS_EXT}" ""
  ${If} $0 == "${CHRIS_PROGID}"
    DeleteRegValue HKCU "Software\Classes\${CHRIS_EXT}" ""
    DeleteRegValue HKCU "Software\Classes\${CHRIS_EXT}" "Content Type"
  ${EndIf}
  DeleteRegValue HKCU "Software\Classes\${CHRIS_EXT}\OpenWithProgids" "${CHRIS_PROGID}"
  DeleteRegKey /ifempty HKCU "Software\Classes\${CHRIS_EXT}\OpenWithProgids"
  DeleteRegKey /ifempty HKCU "Software\Classes\${CHRIS_EXT}"
  DeleteRegKey HKCU "Software\Classes\${CHRIS_PROGID}"
  Pop $0
  ; SHCNE_ASSOCCHANGED: Explorer refreshes icons and "open with".
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

; Install for the current user only: skips the "who should this be installed for" page.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!ifndef BUILD_UNINSTALLER
  Var chrisAssociate    ; 1 = associate .chris files (the checkbox state)
  Var chrisAssociateBox ; the checkbox

  !macro customInit
    StrCpy $chrisAssociate 1
  !macroend

  ; The "Opções" page, shown before the files are copied.
  !macro customPageAfterChangeDir
    Page custom chrisOptionsPageCreate chrisOptionsPageLeave

    Function chrisOptionsPageCreate
      !insertmacro MUI_HEADER_TEXT "Opções" "Instalação do chris-editor-2000 para o seu usuário."
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}
      ${NSD_CreateLabel} 0 0 100% 24u "O app é instalado só para o seu usuário, sem pedir permissão de administrador, com atalhos na área de trabalho e no menu Iniciar."
      Pop $0
      ${NSD_CreateCheckbox} 0 36u 100% 12u "Associar arquivos .chris ao chris-editor-2000"
      Pop $chrisAssociateBox
      ${NSD_SetState} $chrisAssociateBox $chrisAssociate
      ${NSD_CreateLabel} 12u 50u 95% 24u "Os projetos (.chris) passam a abrir no editor com um clique duplo e ganham o ícone do chris-editor-2000."
      Pop $0
      nsDialogs::Show
    FunctionEnd

    Function chrisOptionsPageLeave
      ${NSD_GetState} $chrisAssociateBox $chrisAssociate
    FunctionEnd
  !macroend

  ; Runs at the end of the install section ($appExe is the installed app).
  !macro customInstall
    ${If} $chrisAssociate == 1
      WriteRegStr HKCU "Software\Classes\${CHRIS_EXT}" "" "${CHRIS_PROGID}"
      WriteRegStr HKCU "Software\Classes\${CHRIS_EXT}" "Content Type" "application/x-chris-editor-project"
      WriteRegStr HKCU "Software\Classes\${CHRIS_EXT}\OpenWithProgids" "${CHRIS_PROGID}" ""
      WriteRegStr HKCU "Software\Classes\${CHRIS_PROGID}" "" "Projeto do chris-editor"
      WriteRegStr HKCU "Software\Classes\${CHRIS_PROGID}\DefaultIcon" "" '"$INSTDIR\resources\file-icon.ico",0'
      WriteRegStr HKCU "Software\Classes\${CHRIS_PROGID}\shell\open\command" "" '"$appExe" "%1"'
      System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
    ${Else}
      !insertmacro chrisRemoveAssociation
    ${EndIf}
  !macroend
!else
  !macro customUnInstall
    !insertmacro chrisRemoveAssociation
  !macroend
!endif
