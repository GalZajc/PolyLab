Option Explicit

Dim shell, fso, projectDir, electronExe
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

projectDir = fso.GetParentFolderName(WScript.ScriptFullName)
electronExe = projectDir & "\node_modules\electron\dist\electron.exe"

If Not fso.FileExists(electronExe) Then
  RunOrQuit "npm install", "PolyLab could not install dependencies."
End If
If Not fso.FileExists(projectDir & "\dist\index.html") Then
  RunOrQuit "npm run build", "PolyLab could not build the app."
End If

shell.Run """" & electronExe & """ """ & projectDir & """", 1, False

Sub RunOrQuit(command, errorMessage)
  If shell.Run("cmd /c cd /d """ & projectDir & """ && " & command, 1, True) <> 0 Then
    MsgBox errorMessage, vbCritical, "PolyLab"
    WScript.Quit 1
  End If
End Sub
