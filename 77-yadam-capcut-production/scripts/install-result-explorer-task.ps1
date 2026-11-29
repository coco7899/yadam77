param(
    [Parameter(Mandatory)][string]$DashboardRoot,
    [switch]$RunBridge
)

$ErrorActionPreference = 'Stop'
$dashboardPath = (Resolve-Path -LiteralPath $DashboardRoot).Path
$bridgePath = (Resolve-Path -LiteralPath (Join-Path $dashboardPath 'result-explorer.mjs')).Path
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$bridgeArgument = '"' + $bridgePath + '"'
if ($RunBridge) {
    $runtime = Join-Path $dashboardPath '.runtime'
    [IO.Directory]::CreateDirectory($runtime) | Out-Null
    $process = Start-Process -FilePath $node -ArgumentList $bridgeArgument -WorkingDirectory $dashboardPath -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput (Join-Path $runtime 'result-explorer.log') -RedirectStandardError (Join-Path $runtime 'result-explorer-error.log')
    exit $process.ExitCode
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$taskName = 'LALA Yadam 77 Result Explorer'
$shell = Get-Command pwsh.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($shell) {
    $arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -File "{0}" -DashboardRoot "{1}" -RunBridge' -f $PSCommandPath,$dashboardPath
    $action = New-ScheduledTaskAction -Execute $shell.Source -Argument $arguments -WorkingDirectory $dashboardPath
} else {
    $action = New-ScheduledTaskAction -Execute $node -Argument $bridgeArgument -WorkingDirectory $dashboardPath
}
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity.Name
$principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Opens registered Yadam result files in the Windows sign-in session.' -Force | Out-Null
$task = Get-ScheduledTask -TaskName $taskName
if ($task.State -ne 'Running') { Start-ScheduledTask -TaskName $taskName }
$task | Select-Object TaskName,State,@{Name='User';Expression={$_.Principal.UserId}}
