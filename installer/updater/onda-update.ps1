<#
  Onda Player - aggiornatore automatico per Windows (AGPLv3, come il progetto originale).

  Gira come SYSTEM ogni 2 minuti (attività pianificata "Onda Player\Aggiornamento", creata dall'installer di Onda).
  Il player, che non ha i permessi di amministratore, lascia in %ProgramData%\Onda Player\update:
    package.msi      l'installer ricevuto da Onda
    manifest.sig     firma (RSA, SHA-256, base64) del manifesto
    manifest.json    {"schema":"onda-update-1","version","kind":"msi","file","size","sha256","expires_at",...}
  La cartella è scrivibile da tutti gli utenti, quindi qui si fida solo della firma: copio i file in una cartella
  temporanea di SYSTEM, verifico la firma con la chiave pubblica scritta dall'installer di Onda
  (HKLM\SOFTWARE\Onda\Onda Player › UpdateKey), la scadenza e l'impronta del pacchetto; solo allora chiudo il player,
  installo in silenzio e lo riavvio nella sessione dell'utente collegato. L'esito va in status.json, che il player
  riferisce a Onda. Registro: %SystemRoot%\Temp\onda-player-update.log (o la cartella temporanea di SYSTEM).
#>
$ErrorActionPreference = 'Stop'
$stage = Join-Path $env:ProgramData 'Onda Player\update'
$manifestPath = Join-Path $stage 'manifest.json'

# Stato di sicurezza del PC (una volta all'ora): BitLocker, Defender, firewall, riavvio in sospeso, ultimo
# aggiornamento di Windows, utente dello schermo e se è amministratore. Lo legge il player e lo riferisce a Onda.
function Write-Security {
  $o = [ordered]@{ at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
  try { $o.os = (Get-CimInstance Win32_OperatingSystem | ForEach-Object { "$($_.Caption) ($($_.BuildNumber))" }) } catch { }
  try { $o.bitlocker = [string](Get-BitLockerVolume -MountPoint $env:SystemDrive -ErrorAction Stop).ProtectionStatus } catch { $o.bitlocker = 'sconosciuto' }
  try {
    $mp = Get-MpComputerStatus -ErrorAction Stop
    $o.defender = [bool]$mp.RealTimeProtectionEnabled; $o.defender_signature_days = [int]$mp.AntivirusSignatureAge
  } catch { $o.defender = $null }
  try {
    $off = @(Get-NetFirewallProfile -ErrorAction Stop | Where-Object { -not $_.Enabled } | ForEach-Object { $_.Name })
    $o.firewall = ($off.Count -eq 0); $o.firewall_off = ($off -join ',')
  } catch { $o.firewall = $null }
  $o.reboot_pending = (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') -or
                      (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending')
  try {
    $hf = Get-HotFix -ErrorAction Stop | Where-Object { $_.InstalledOn } | Sort-Object InstalledOn -Descending | Select-Object -First 1
    if ($hf) { $o.last_update = $hf.InstalledOn.ToString('yyyy-MM-dd') }
  } catch { }
  try { $o.kiosk_user = [string](Get-ItemProperty 'HKLM:\SOFTWARE\Onda\Onda Player' -ErrorAction Stop).KioskUser } catch { $o.kiosk_user = '' }
  try { $o.autologon = ((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon').AutoAdminLogon -eq '1') } catch { }
  try {
    $user = (Get-CimInstance Win32_ComputerSystem).UserName
    $o.session_user = [string]$user
    if ($user) {
      $admins = (New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')).Translate([Security.Principal.NTAccount]).Value.Split('\')[-1]
      $names = @(Get-LocalGroupMember -Group $admins -ErrorAction Stop | ForEach-Object { $_.Name })
      $o.session_admin = [bool]($names -contains $user)
    }
  } catch { }
  try {
    if (-not (Test-Path -LiteralPath $stage)) { return }
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('onda-security-' + [guid]::NewGuid().ToString('N') + '.json')
    [IO.File]::WriteAllText($tmp, ($o | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $tmp -Destination (Join-Path $stage 'security.json') -Force
  } catch { }
}
# Firewall per il server della coda della sede (porta 9710), che Onda Player avvia quando Onda glielo chiede
# (src/main/onda/queue.ts): solo dalla rete locale e solo per il programma del player. Senza la regola Windows
# chiederebbe il permesso con una finestra sullo schermo, e sul PC dedicato (onda-kiosk.ps1) la porta resterebbe chiusa.
function Ensure-QueueFirewall {
  $player = Join-Path (Split-Path (Split-Path $PSScriptRoot)) 'onda-player.exe'
  if (-not (Test-Path -LiteralPath $player)) { return }
  if (Get-NetFirewallRule -DisplayName 'Onda Player - server della coda' -ErrorAction SilentlyContinue) { return }
  New-NetFirewallRule -DisplayName 'Onda Player - server della coda' -Direction Inbound -Action Allow -Protocol TCP `
    -LocalPort 9710 -RemoteAddress LocalSubnet -Program $player -Profile Any | Out-Null
}
$secFile = Join-Path $stage 'security.json'
if ($env:ONDA_SECURITY_NOW -or -not (Test-Path -LiteralPath $secFile) -or
    ((Get-Date) - (Get-Item -LiteralPath $secFile).LastWriteTime).TotalMinutes -gt 55) {
  try { Write-Security } catch { }
  try { Ensure-QueueFirewall } catch { }
}

if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { exit 0 }

$tmpRoot = [IO.Path]::GetTempPath()
$logFile = Join-Path $tmpRoot 'onda-player-update.log'
function Log([string]$msg) {
  try { Add-Content -LiteralPath $logFile -Value ("{0:u} {1}" -f (Get-Date), $msg) } catch { }
}

$work = Join-Path $tmpRoot ('onda-update-' + [guid]::NewGuid().ToString('N'))
$version = ''

function Write-Status([string]$state, [string]$detail) {
  # scrivo in una cartella mia e poi sposto: un collegamento lasciato al posto di status.json viene sostituito,
  # non seguito
  try {
    $obj = [ordered]@{ version = $version; state = $state; detail = $detail; at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
    $tmp = Join-Path $work 'status.json'
    [IO.File]::WriteAllText($tmp, ($obj | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $tmp -Destination (Join-Path $stage 'status.json') -Force
  } catch { Log "status.json non scritto: $_" }
}

function Clear-Stage {
  foreach ($n in 'manifest.json', 'manifest.sig', 'package.msi') {
    Remove-Item -LiteralPath (Join-Path $stage $n) -Force -ErrorAction SilentlyContinue
  }
}

function Get-PlayerUsers {
  # chi sta usando il player: lo riavvio nella sua sessione, anche se è bloccata o disconnessa (lì
  # Win32_ComputerSystem.UserName è vuoto). Senza player acceso: chi ha la sessione di Windows (explorer.exe).
  foreach ($name in 'onda-player.exe', 'explorer.exe') {
    $users = @(Get-CimInstance Win32_Process -Filter "Name='$name'" -ErrorAction SilentlyContinue | ForEach-Object {
        $o = Invoke-CimMethod -InputObject $_ -MethodName GetOwner -ErrorAction SilentlyContinue
        if ($o -and $o.User -and $o.User -ne 'SYSTEM') { if ($o.Domain) { "$($o.Domain)\$($o.User)" } else { $o.User } }
      } | Select-Object -Unique)
    if ($users.Count -gt 0) { return $users }
  }
  $u = (Get-CimInstance Win32_ComputerSystem).UserName
  if ($u) { return @($u) }
  return @()
}

function Start-PlayerForUser([string]$exe, [string[]]$users) {
  # il player è un'app con finestra: va avviato nella sessione di chi lo usava, non come SYSTEM
  if (-not $users -or $users.Count -eq 0) { Log 'Nessun utente collegato: il player partirà al prossimo accesso'; return }
  $user = $users[0]
  $name = 'Riavvio ' + [guid]::NewGuid().ToString('N').Substring(0, 8)
  try {
    $action = New-ScheduledTaskAction -Execute $exe
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskPath '\Onda Player\' -TaskName $name -Action $action -Principal $principal -Force | Out-Null
    Start-ScheduledTask -TaskPath '\Onda Player\' -TaskName $name
    Start-Sleep -Seconds 10
    Log "Player riavviato per $user"
  } catch { Log "Riavvio del player non riuscito per ${user}: $_" }
  finally { Unregister-ScheduledTask -TaskPath '\Onda Player\' -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue }
}

try {
  $item = Get-Item -LiteralPath $stage -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'la cartella di attesa è un collegamento' }
  New-Item -ItemType Directory -Path $work | Out-Null
  foreach ($n in 'manifest.json', 'manifest.sig', 'package.msi') {
    $src = Join-Path $stage $n
    if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { throw "manca $n" }
    Copy-Item -LiteralPath $src -Destination (Join-Path $work $n)
  }
  Clear-Stage

  $reg = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Onda\Onda Player'
  if (-not $reg.UpdateKey) { throw 'chiave pubblica di Onda assente: installa il player con un installer scaricato da Onda' }
  $rsa = New-Object Security.Cryptography.RSACryptoServiceProvider
  $rsa.FromXmlString($reg.UpdateKey)
  $bytes = [IO.File]::ReadAllBytes((Join-Path $work 'manifest.json'))
  $sig = [Convert]::FromBase64String(([IO.File]::ReadAllText((Join-Path $work 'manifest.sig'))).Trim())
  if (-not $rsa.VerifyData($bytes, 'SHA256', $sig)) { throw 'firma non valida: pacchetto scartato' }

  $m = [Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
  $version = [string]$m.version
  if ($m.schema -ne 'onda-update-1' -or $m.kind -ne 'msi') { throw 'manifesto di un altro tipo' }
  $expires = [DateTimeOffset]::Parse([string]$m.expires_at, [Globalization.CultureInfo]::InvariantCulture)
  if ($expires -lt [DateTimeOffset]::UtcNow) { throw 'manifesto scaduto' }
  $msi = Join-Path $work 'package.msi'
  if ((Get-Item -LiteralPath $msi).Length -ne [long]$m.size) { throw 'dimensione del pacchetto diversa' }
  if ((Get-FileHash -LiteralPath $msi -Algorithm SHA256).Hash.ToLower() -ne ([string]$m.sha256).ToLower()) {
    throw 'impronta del pacchetto diversa'
  }

  Log "Installo Onda Player $version"
  Write-Status 'installing' ''
  $players = Get-PlayerUsers
  Log ("Utenti del player: " + ($(if ($players.Count) { $players -join ', ' } else { 'nessuno' })))
  Get-Process -Name 'onda-player' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 3
  $msiLog = Join-Path $work 'msiexec.log'
  $p = Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -Wait -PassThru -WindowStyle Hidden `
    -ArgumentList @('/i', "`"$msi`"", '/qn', '/norestart', '/l*v', "`"$msiLog`"")
  $installFolder = (Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Onda\Onda Player').InstallFolder
  if ($p.ExitCode -eq 0 -or $p.ExitCode -eq 3010) {
    Log "Installato $version (msiexec $($p.ExitCode))"
    Write-Status 'installed' ''
  } else {
    Log "msiexec non riuscito: $($p.ExitCode)"
    Copy-Item -LiteralPath $msiLog -Destination (Join-Path $tmpRoot 'onda-player-update-msiexec.log') -Force -ErrorAction SilentlyContinue
    Write-Status 'failed' "installazione non riuscita (msiexec $($p.ExitCode))"
  }
  if ($installFolder) { Start-PlayerForUser (Join-Path $installFolder 'onda-player.exe') $players }
} catch {
  Log "Aggiornamento scartato: $_"
  if (-not (Test-Path -LiteralPath $work)) { New-Item -ItemType Directory -Path $work -ErrorAction SilentlyContinue | Out-Null }
  Clear-Stage
  Write-Status 'failed' ([string]$_.Exception.Message)
} finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
