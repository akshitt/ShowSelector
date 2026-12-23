Option Explicit

Dim fso, shell, appDir, url, healthUrl, shutdownUrl, i, isUp
Dim browserExe, profileDir, candidates, candidate, cmd

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
url = "http://localhost:3456"
healthUrl = url & "/api/health"
shutdownUrl = url & "/api/shutdown"
profileDir = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\ShowSelectorAppProfile"

Function CheckHealth(endpoint)
    On Error Resume Next
    Dim req
    Set req = CreateObject("MSXML2.XMLHTTP")
    req.Open "GET", endpoint, False
    req.Send
    If Err.Number = 0 And req.Status = 200 Then
        CheckHealth = True
    Else
        CheckHealth = False
    End If
    Err.Clear
    On Error GoTo 0
End Function

Sub RequestShutdown(endpoint)
    On Error Resume Next
    Dim req
    Set req = CreateObject("MSXML2.XMLHTTP")
    req.Open "POST", endpoint, False
    req.Send ""
    Err.Clear
    On Error GoTo 0
End Sub

isUp = CheckHealth(healthUrl)

If Not isUp Then
    shell.CurrentDirectory = appDir
    shell.Run "cmd /c node server.js --auto-shutdown", 0, False
    For i = 1 To 25
        WScript.Sleep 200
        If CheckHealth(healthUrl) Then
            isUp = True
            Exit For
        End If
    Next
End If

browserExe = ""
candidates = Array( _
    shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\Google\Chrome\Application\chrome.exe", _
    shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Google\Chrome\Application\chrome.exe", _
    shell.ExpandEnvironmentStrings("%LocalAppData%") & "\Google\Chrome\Application\chrome.exe" _
)

For Each candidate In candidates
    If fso.FileExists(candidate) Then
        browserExe = candidate
        Exit For
    End If
Next

If browserExe <> "" Then
    cmd = """" & browserExe & """ --app=" & url & " --user-data-dir=""" & profileDir & """ --window-size=1280,860 --no-first-run --no-default-browser-check"
    shell.Run cmd, 1, True
    RequestShutdown shutdownUrl
Else
    MsgBox "Google Chrome was not found on this PC.", vbExclamation, "ShowSelector"
End If
