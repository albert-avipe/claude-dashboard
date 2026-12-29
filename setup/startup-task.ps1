# Registers the "Claude Dashboard" scheduled task, which starts the server at logon and whenever
# bin/ensure-server.js asks for it. A process the Task Scheduler starts belongs to no Claude Code
# session, so closing a session does not end it. conhost --headless runs node without a window.
param(
  [Parameter(Mandatory = $true)][string]$Repo,
  [Parameter(Mandatory = $true)][string]$Node,
  [Parameter(Mandatory = $true)][string]$TaskName
)
$ErrorActionPreference = 'Stop'

$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$server = Join-Path $Repo 'server\server.js'
$conhost = Join-Path $env:WINDIR 'System32\conhost.exe'

$action = New-ScheduledTaskAction -Execute $conhost -Argument "--headless `"$Node`" `"$server`"" -WorkingDirectory $Repo
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
# No execution time limit: by default the Task Scheduler stops a task after 72 hours.
# Priority 4 is a normal process. The default, 7, runs it as a background one (below normal CPU,
# I/O and memory priority), which under a heavy build stalls every request for seconds or minutes.
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -Priority 4
# Runs as the signed-in user, so the server reads the gh credentials stored for that user.
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'Starts the Claude Dashboard server (http://127.0.0.1:7777).' -Force | Out-Null
Write-Output "scheduled task `"$TaskName`" registered"
