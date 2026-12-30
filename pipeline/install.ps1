param([Parameter(Mandatory=$true)][string]$Collector)
$ErrorActionPreference = 'Stop'
$folder = (Resolve-Path -LiteralPath $Collector).Path
$python = (Resolve-Path -LiteralPath (Join-Path $folder '.venv\Scripts\python.exe')).Path
$script = Join-Path $PSScriptRoot 'weekly.py'
if (!(Test-Path (Join-Path $folder 'orbit_jobs\__main__.py'))) { throw 'Missing orbit_jobs collector' }
Get-Command node.exe | Out-Null
$action = New-ScheduledTaskAction -Execute $python -Argument ('"{0}" weekly "{1}"' -f $script,$folder) -WorkingDirectory $folder
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At '9:00AM'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'Startup Orbit weekly review' -Action $action -Trigger $trigger -Settings $settings -Description 'Discover employers and dry-run the Orbit jobs refresh'
