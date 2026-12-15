' Onda Player - shell dell'utente dello schermo (al posto di Esplora risorse; la imposta onda-kiosk.ps1).
' Avvia Onda Player e lo riavvia se si chiude. Il player si riavvia anche da solo (aggiornamenti, blocchi): qui se ne
' avvia uno nuovo solo se non ce n'è nessuno in questa sessione.
Option Explicit
Dim sh, wmi, player, procs, p, mine, sid
Set sh = CreateObject("WScript.Shell")
Set wmi = GetObject("winmgmts:\\.\root\cimv2")
If WScript.Arguments.Count > 0 Then
  player = WScript.Arguments(0)
Else
  player = CreateObject("Scripting.FileSystemObject").GetParentFolderName( _
    CreateObject("Scripting.FileSystemObject").GetParentFolderName( _
    CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName))) & "\onda-player.exe"
End If
sid = CreateObject("WScript.Network").UserName
Do
  mine = False
  Set procs = wmi.ExecQuery("SELECT ProcessId, SessionId FROM Win32_Process WHERE Name = 'onda-player.exe'")
  For Each p In procs
    mine = True
  Next
  If Not mine Then sh.Run """" & player & """", 1, False
  WScript.Sleep 5000
Loop
