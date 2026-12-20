<#
  Onda Player - PC dedicato allo schermo (AGPLv3, come il progetto originale).

  Da lanciare una volta come amministratore, dopo aver installato Onda Player con l'installer di Onda:
    powershell -ExecutionPolicy Bypass -File "C:\Program Files\Onda\Onda Player\resources\updater\onda-kiosk.ps1"
  Opzioni: -Utente OndaSchermo   nome dell'utente Windows dello schermo (creato se non c'è)
           -OraInizio 7 -OraFine 23   orario di attività per Windows Update (fuori da qui installa e riavvia)
           -Togli             riporta il PC com'era (l'utente resta, senza accesso automatico; -EliminaUtente lo toglie)
           -Player <percorso> onda-player.exe da usare (di serie quello accanto a questo script)
           -CopiaDa <cartella> dati del player da copiare all'utente dello schermo (di serie quelli di chi lancia lo
                              script: se il PC è già abbinato, lo schermo resta abbinato senza un codice nuovo)

  Cosa fa:
  1. utente Windows **senza diritti di amministratore**, password casuale che nessuno deve sapere, accesso automatico
     all'avvio; la password è un segreto LSA (cifrato da Windows), non un valore leggibile nel registro;
  2. per quell'utente niente desktop: al posto di Esplora risorse parte Onda Player (e riparte se si chiude), niente
     Gestione attività, blocco del PC, cambio password, notifiche;
  3. schermo e PC mai in sospensione (con la corrente), ibernazione spenta;
  4. Windows Update installa e riavvia fuori dall'orario di attività (di serie 7-23);
  5. firewall: webhook locale del player (porta 9697) e server della coda (9710) solo dalla rete locale; tolte le regole larghe che Windows crea
     quando qualcuno risponde "Consenti" alla prima richiesta.
  Per amministrare il PC: accedi con il tuo utente amministratore (Ctrl+Alt+Canc › Cambia utente, oppure tieni premuto
  Maiusc all'avvio per saltare l'accesso automatico) o usa il controllo remoto di Onda.
  Registro: %ProgramData%\Onda Player\kiosk.log
#>
[CmdletBinding()]
param(
  [string]$Utente = 'OndaSchermo',
  [ValidateRange(0, 23)][int]$OraInizio = 7,
  [ValidateRange(1, 24)][int]$OraFine = 23,
  [switch]$Togli,
  [switch]$EliminaUtente,
  [string]$Player = '',
  [string]$CopiaDa = $env:APPDATA
)
$ErrorActionPreference = 'Stop'
$logDir = Join-Path $env:ProgramData 'Onda Player'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir 'kiosk.log'
function Log([string]$m) { $line = ("{0:u} {1}" -f (Get-Date), $m); Write-Host $m; Add-Content -LiteralPath $logFile -Value $line }

$id = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $id.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Serve un prompt di PowerShell aperto come amministratore.'
}
if ($Utente -notmatch '^[A-Za-z][A-Za-z0-9_-]{2,19}$') { throw "Nome utente non valido: $Utente" }
if ($OraFine -le $OraInizio -or ($OraFine - $OraInizio) -gt 18) {
  throw 'Orario di attività non valido: fine dopo l''inizio, al massimo 18 ore (limite di Windows).'
}
if (-not $Player) { $Player = Join-Path (Split-Path (Split-Path $PSScriptRoot)) 'onda-player.exe' }
$shellVbs = Join-Path $PSScriptRoot 'onda-kiosk-shell.vbs'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class OndaLsa {
  [StructLayout(LayoutKind.Sequential)] struct LSA_UNICODE_STRING { public ushort Length; public ushort MaximumLength; public IntPtr Buffer; }
  [StructLayout(LayoutKind.Sequential)] struct LSA_OBJECT_ATTRIBUTES { public int Length; public IntPtr RootDirectory; public IntPtr ObjectName; public uint Attributes; public IntPtr SecurityDescriptor; public IntPtr SecurityQualityOfService; }
  [DllImport("advapi32.dll")] static extern uint LsaOpenPolicy(IntPtr system, ref LSA_OBJECT_ATTRIBUTES attrs, uint access, out IntPtr handle);
  [DllImport("advapi32.dll")] static extern uint LsaStorePrivateData(IntPtr handle, ref LSA_UNICODE_STRING key, IntPtr data);
  [DllImport("advapi32.dll")] static extern uint LsaStorePrivateData(IntPtr handle, ref LSA_UNICODE_STRING key, ref LSA_UNICODE_STRING data);
  [DllImport("advapi32.dll")] static extern uint LsaRetrievePrivateData(IntPtr handle, ref LSA_UNICODE_STRING key, out IntPtr data);
  [DllImport("advapi32.dll")] static extern uint LsaClose(IntPtr handle);
  [DllImport("advapi32.dll")] static extern uint LsaFreeMemory(IntPtr buffer);
  [DllImport("advapi32.dll")] static extern int LsaNtStatusToWinError(uint status);
  [DllImport("userenv.dll", CharSet = CharSet.Unicode)] public static extern int CreateProfile(string sid, string user, StringBuilder path, uint size);
  static LSA_UNICODE_STRING Str(string s) {
    var u = new LSA_UNICODE_STRING(); u.Buffer = Marshal.StringToHGlobalUni(s);
    u.Length = (ushort)(s.Length * 2); u.MaximumLength = (ushort)(s.Length * 2 + 2); return u;
  }
  static IntPtr Open() {
    var a = new LSA_OBJECT_ATTRIBUTES(); IntPtr h;
    uint st = LsaOpenPolicy(IntPtr.Zero, ref a, 0x00000002 | 0x00000020 | 0x00000004, out h);
    if (st != 0) throw new System.ComponentModel.Win32Exception(LsaNtStatusToWinError(st));
    return h;
  }
  public static void Store(string key, string value) {
    IntPtr h = Open(); var k = Str(key);
    try {
      uint st;
      // PowerShell passa $null come stringa vuota: vuota = cancella il segreto
      if (string.IsNullOrEmpty(value)) st = LsaStorePrivateData(h, ref k, IntPtr.Zero);
      else { var v = Str(value); st = LsaStorePrivateData(h, ref k, ref v); Marshal.FreeHGlobal(v.Buffer); }
      if (st != 0 && !string.IsNullOrEmpty(value)) throw new System.ComponentModel.Win32Exception(LsaNtStatusToWinError(st));
    } finally { Marshal.FreeHGlobal(k.Buffer); LsaClose(h); }
  }
  public static bool Exists(string key) {
    IntPtr h = Open(); var k = Str(key); IntPtr d;
    try { uint st = LsaRetrievePrivateData(h, ref k, out d); if (st == 0 && d != IntPtr.Zero) { LsaFreeMemory(d); return true; } return false; }
    finally { Marshal.FreeHGlobal(k.Buffer); LsaClose(h); }
  }
}
'@

$winlogon = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
$ondaKey = 'HKLM:\SOFTWARE\Onda\Onda Player'

function Get-UserSid([string]$name) {
  (New-Object Security.Principal.NTAccount($env:COMPUTERNAME, $name)).Translate([Security.Principal.SecurityIdentifier]).Value
}

function With-UserHive([string]$name, [scriptblock]$action) {
  # registro dell'utente: quello caricato se è collegato, altrimenti il suo NTUSER.DAT caricato a parte
  $sid = Get-UserSid $name
  if (Test-Path "Registry::HKEY_USERS\$sid") { & $action "Registry::HKEY_USERS\$sid"; return }
  $profile = (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid" -ErrorAction SilentlyContinue).ProfileImagePath
  if (-not $profile) {
    $sb = New-Object Text.StringBuilder 260
    $hr = [OndaLsa]::CreateProfile($sid, $name, $sb, 260)
    if ($hr -ne 0 -and $hr -ne -2147024713) { throw ("Profilo dell'utente non creato (0x{0:X8})" -f $hr) }
    $profile = (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid").ProfileImagePath
  }
  $hive = Join-Path $profile 'NTUSER.DAT'
  & reg.exe load 'HKU\OndaKiosk' $hive | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Registro dell'utente $name non caricato" }
  try { & $action 'Registry::HKEY_USERS\OndaKiosk' }
  finally {
    [GC]::Collect(); [GC]::WaitForPendingFinalizers()
    & reg.exe unload 'HKU\OndaKiosk' | Out-Null
  }
}

function Set-Values([string]$path, [hashtable]$values) {
  if (-not (Test-Path $path)) { New-Item -Path $path -Force | Out-Null }
  foreach ($k in $values.Keys) {
    $v = $values[$k]
    $type = if ($v -is [int]) { 'DWord' } else { 'String' }
    New-ItemProperty -Path $path -Name $k -Value $v -PropertyType $type -Force | Out-Null
  }
}

if ($Togli) {
  Log "Tolgo la modalità PC dedicato (utente $Utente)"
  $auto = Get-ItemProperty $winlogon -ErrorAction SilentlyContinue
  if ($auto.DefaultUserName -eq $Utente) {
    Set-ItemProperty $winlogon -Name AutoAdminLogon -Value '0'
    Remove-ItemProperty $winlogon -Name DefaultPassword -ErrorAction SilentlyContinue
    [OndaLsa]::Store('DefaultPassword', $null)
  }
  if (Get-LocalUser -Name $Utente -ErrorAction SilentlyContinue) {
    With-UserHive $Utente {
      param($root)
      Remove-ItemProperty "$root\Software\Microsoft\Windows NT\CurrentVersion\Winlogon" -Name Shell -ErrorAction SilentlyContinue
      Remove-Item "$root\Software\Microsoft\Windows\CurrentVersion\Policies\System" -Recurse -ErrorAction SilentlyContinue
      Remove-Item "$root\Software\Policies\Microsoft\Windows\Explorer" -Recurse -ErrorAction SilentlyContinue
      Remove-Item "$root\Software\Policies\Microsoft\Windows\EdgeUI" -Recurse -ErrorAction SilentlyContinue
    }
    if ($EliminaUtente) { Remove-LocalUser -Name $Utente; Log "Utente $Utente eliminato" }
  }
  Get-NetFirewallRule -DisplayName 'Onda Player - webhook locale' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  Remove-ItemProperty $ondaKey -Name KioskUser -ErrorAction SilentlyContinue
  Log 'Fatto: al prossimo avvio Windows chiede di accedere come prima.'
  exit 0
}

if (-not (Test-Path -LiteralPath $Player)) { throw "Onda Player non trovato in ${Player}: installalo prima con l'installer di Onda." }
if (-not (Test-Path -LiteralPath $shellVbs)) { throw "Manca $shellVbs (installazione di Onda Player incompleta)." }

# 1. utente senza diritti di amministratore, password casuale, accesso automatico
$chars = [char[]]'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!#%+=?'
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$bytes = New-Object byte[] 28; $rng.GetBytes($bytes)
$plain = -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
$secure = ConvertTo-SecureString $plain -AsPlainText -Force
$u = Get-LocalUser -Name $Utente -ErrorAction SilentlyContinue
if ($u) {
  Set-LocalUser -Name $Utente -Password $secure -PasswordNeverExpires $true
  Enable-LocalUser -Name $Utente
  Log "Utente ${Utente}: password rinnovata"
} else {
  New-LocalUser -Name $Utente -Password $secure -FullName 'Onda - schermo' -Description 'Utente dello schermo (Onda Player)' `
    -PasswordNeverExpires -UserMayNotChangePassword | Out-Null
  Log "Utente $Utente creato"
}
$usersGroup = (New-Object Security.Principal.SecurityIdentifier('S-1-5-32-545')).Translate([Security.Principal.NTAccount]).Value.Split('\')[-1]
$adminsGroup = (New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')).Translate([Security.Principal.NTAccount]).Value.Split('\')[-1]
try { Add-LocalGroupMember -Group $usersGroup -Member $Utente -ErrorAction Stop } catch { }
try { Remove-LocalGroupMember -Group $adminsGroup -Member $Utente -ErrorAction Stop; Log "Tolto $Utente dagli amministratori" } catch { }
Set-ItemProperty $winlogon -Name AutoAdminLogon -Value '1'
Set-ItemProperty $winlogon -Name DefaultUserName -Value $Utente
Set-ItemProperty $winlogon -Name DefaultDomainName -Value $env:COMPUTERNAME
Remove-ItemProperty $winlogon -Name DefaultPassword -ErrorAction SilentlyContinue      # mai in chiaro nel registro
Remove-ItemProperty $winlogon -Name AutoLogonCount -ErrorAction SilentlyContinue
[OndaLsa]::Store('DefaultPassword', $plain)
$plain = $null
Log 'Accesso automatico impostato (password come segreto LSA)'

# 2. al posto del desktop: Onda Player, che riparte se si chiude; niente Gestione attività, blocco, notifiche
$shellCmd = "wscript.exe //B //Nologo `"$shellVbs`" `"$Player`""
With-UserHive $Utente {
  param($root)
  Set-Values "$root\Software\Microsoft\Windows NT\CurrentVersion\Winlogon" @{ Shell = $shellCmd }
  Set-Values "$root\Software\Microsoft\Windows\CurrentVersion\Policies\System" @{
    DisableTaskMgr = 1; DisableLockWorkstation = 1; DisableChangePassword = 1 }
  Set-Values "$root\Software\Policies\Microsoft\Windows\Explorer" @{ DisableNotificationCenter = 1 }
  Set-Values "$root\Software\Microsoft\Windows\CurrentVersion\PushNotifications" @{ ToastEnabled = 0 }
  # gesti dai bordi di Windows spenti (Centro notifiche, widget, Visualizzazione attività): i bordi servono alle
  # gesture di Onda (composizioni, Onda 0.106.0)
  Set-Values "$root\Software\Policies\Microsoft\Windows\EdgeUI" @{ AllowEdgeSwipe = 0 }
}
Log "Al posto del desktop per ${Utente}: $shellCmd"

# dati del player (identità e abbinamento): copiati dall'utente che ha già abbinato lo schermo
$src = Join-Path $CopiaDa 'onda-player'
if ($CopiaDa -and (Test-Path -LiteralPath (Join-Path $src 'onda.json'))) {
  $sid = Get-UserSid $Utente
  $profile = (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid").ProfileImagePath
  $dest = Join-Path $profile 'AppData\Roaming\onda-player'
  if (-not (Test-Path -LiteralPath (Join-Path $dest 'onda.json'))) {
    Get-Process onda-player -ErrorAction SilentlyContinue | Stop-Process -Force
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    Get-ChildItem -LiteralPath $src -Force | Where-Object { $_.Name -notmatch '^(Cache|Code Cache|GPUCache|logs?)$' } |
      Copy-Item -Destination $dest -Recurse -Force
    & icacls.exe $dest /setowner "$env:COMPUTERNAME\$Utente" /T /C /Q | Out-Null
    & icacls.exe $dest /grant "$env:COMPUTERNAME\${Utente}:(OI)(CI)F" /T /C /Q | Out-Null
    Log "Dati del player copiati da ${src}: lo schermo resta abbinato"
  } else { Log "L'utente $Utente ha già i suoi dati del player: non li sovrascrivo" }
} else { Log "Nessun dato del player da copiare: al primo avvio lo schermo mostra il codice da abbinare" }

# 3. mai in sospensione (con la corrente)
foreach ($a in @('monitor-timeout-ac 0', 'standby-timeout-ac 0', 'hibernate-timeout-ac 0', 'disk-timeout-ac 0')) {
  & powercfg.exe /change $a.Split(' ')[0] $a.Split(' ')[1] | Out-Null
}
& powercfg.exe /hibernate off | Out-Null
Log 'Risparmio energia: schermo e PC sempre accesi, ibernazione spenta'

# 4. Windows Update fuori dall'orario di attività
Set-Values 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings' @{ ActiveHoursStart = $OraInizio; ActiveHoursEnd = ($OraFine % 24) }
Log "Windows Update: orario di attività $OraInizio-$OraFine"

# 5. firewall: webhook locale solo dalla rete locale; via le regole larghe create dalla richiesta di Windows
Get-NetFirewallRule -DisplayName 'Onda Player - webhook locale' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName 'Onda Player - webhook locale' -Direction Inbound -Action Allow -Protocol TCP `
  -LocalPort 9697 -RemoteAddress LocalSubnet -Program $Player -Profile Any | Out-Null
$broad = Get-NetFirewallApplicationFilter -Program $Player -ErrorAction SilentlyContinue | Get-NetFirewallRule |
  Where-Object { $_.Direction -eq 'Inbound' -and $_.DisplayName -notin 'Onda Player - webhook locale', 'Onda Player - server della coda' }
foreach ($r in $broad) { Remove-NetFirewallRule -Name $r.Name; Log "Tolta la regola del firewall larga: $($r.DisplayName)" }
# server della coda della sede (porta 9710, se Onda lo chiede a questo player): solo dalla rete locale
Get-NetFirewallRule -DisplayName 'Onda Player - server della coda' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName 'Onda Player - server della coda' -Direction Inbound -Action Allow -Protocol TCP `
  -LocalPort 9710 -RemoteAddress LocalSubnet -Program $Player -Profile Any | Out-Null
Log 'Firewall: porte 9697 e 9710 solo dalla rete locale'

Set-Values $ondaKey @{ KioskUser = $Utente }
Log "Fatto. Riavvia il PC: entra da solo come $Utente e parte Onda Player."
