# Registra tarefa agendada no Windows Task Scheduler para auditar a plataforma
# a cada 6 horas em segundo plano (sem janela aberta na tela).

$ProjectDir = Split-Path -Parent $PSScriptRoot
$NodePath = (Get-Command node).Source
$ScriptPath = Join-Path $PSScriptRoot "auditar-plataforma.mjs"
$TaskName = "ClariceAchadinhos-Auditoria"

$Action = New-ScheduledTaskAction `
  -Execute $NodePath `
  -Argument "`"$ScriptPath`"" `
  -WorkingDirectory $ProjectDir

$Trigger = New-ScheduledTaskTrigger `
  -Once `
  -At (Get-Date).AddMinutes(2) `
  -RepetitionInterval (New-TimeSpan -Hours 6) `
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
  -Description "Audita disponibilidade web, Supabase e automação da Clarice Achadinhos a cada 6 horas." `
  -Force

Write-Host "Tarefa '$TaskName' registrada para rodar a cada 6 horas em segundo plano." -ForegroundColor Green
