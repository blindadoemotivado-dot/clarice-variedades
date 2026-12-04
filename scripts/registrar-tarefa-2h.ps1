# Registra tarefa agendada no Windows Task Scheduler para rodar a cada 2 horas
# sem abrir janelas na Área de Trabalho.

$ProjectDir = Split-Path -Parent $PSScriptRoot
$NodePath = (Get-Command node).Source
$ScriptPath = Join-Path $PSScriptRoot "publicar-achadinhos-2h.mjs"
$TaskName = "ClariceAchadinhos-Publicar2h"

$Action = New-ScheduledTaskAction `
  -Execute $NodePath `
  -Argument "`"$ScriptPath`"" `
  -WorkingDirectory $ProjectDir

$Trigger = New-ScheduledTaskTrigger `
  -Once `
  -At (Get-Date).AddMinutes(1) `
  -RepetitionInterval (New-TimeSpan -Hours 2) `
  -RepetitionDuration (New-TimeSpan -Days 3650)

$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -Hidden

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $Action `
  -Trigger $Trigger `
  -Settings $Settings `
  -Description "Publica achadinhos da Clarice no Supabase a cada 2 horas em segundo plano." `
  -Force

Write-Host "Tarefa '$TaskName' registrada para rodar a cada 2 horas em segundo plano." -ForegroundColor Green
