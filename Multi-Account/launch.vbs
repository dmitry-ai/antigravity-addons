' 2026-11-14 Dmitrii Fediuk https://github.com/dmitrii-fediuk
Option Explicit
Dim fso, nodePath, pattern, profile, rc, root, script, sh, cmd, idx, arg
' 2026-11-14
' "Replace bootstrap.toString() injection with require, deduplicate Electron window hooks, split update-guard.js, and parameterize scripts from profiles.json":
' https://github.com/dmitry-ai/antigravity-addons/issues/26
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
' 2026-11-28 "Remove hardcoded A6 profile defaults from OAuthBridge and launchers": https://github.com/dmitry-ai/antigravity-addons/issues/76
If 0 = WScript.Arguments.Count Then
	If 0 < InStr(1, LCase(WScript.FullName), "cscript.exe", 1) Then
		WScript.StdErr.WriteLine "launch.vbs: Antigravity profile argument is required"
		WScript.Quit 1
	End If
	Err.Raise 5, "launch.vbs", "Antigravity profile argument is required"
End If
profile = WScript.Arguments(0)
Set pattern = New RegExp
pattern.Pattern = "^A\d+$"
If Not pattern.Test(profile) Then
	Err.Raise 5, "launch.vbs", "Invalid Antigravity profile: " & profile
End If
nodePath = "C:\tools\nodejs\node.exe"
If Not fso.FileExists(nodePath) Then
	nodePath = "node.exe"
End If
root = fso.GetParentFolderName(WScript.ScriptFullName)
script = fso.BuildPath(root, "launcher.js")
' 2026-11-19
' "Bridge Upgrade and OAuth renderer attach through main-process WebContents debugger":
' https://github.com/dmitry-ai/antigravity-addons/issues/52
cmd = """" & nodePath & """ """ & script & """ " & profile
For idx = 1 To WScript.Arguments.Count - 1
	arg = Replace(WScript.Arguments(idx), """", "\""")
	cmd = cmd & " """ & arg & """"
Next
' 2026-12-30
' "Enforce fsync-by-default atomic writes and LKG boot recovery in Antigravity Addons":
' https://github.com/dmitry-ai/antigravity-addons/issues/103
rc = sh.Run(cmd, 0, True)
If 0 <> rc Then
	If 0 < InStr(1, LCase(WScript.FullName), "cscript.exe", 1) Then
		WScript.StdErr.WriteLine "launch.vbs: Antigravity " & profile & " failed with exit code " & rc
	Else
		MsgBox "Antigravity (" & profile & ") failed to launch (exit code " & rc & ")." & vbCrLf & "Check Upgrade\state\boot-crash.log and profile launcher.log.", vbCritical, "Antigravity " & profile
	End If
	WScript.Quit rc
End If
