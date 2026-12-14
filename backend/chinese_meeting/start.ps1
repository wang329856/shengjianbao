$ErrorActionPreference = 'Stop'
$servicePython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $servicePython)) {
    Write-Host '请先按 docs/中文使用指南.md 创建 Python 3.12 环境并安装依赖。'
    Read-Host '按回车退出'
    exit 1
}
Set-Location -LiteralPath $PSScriptRoot
$meetingProfilePath = Join-Path $PSScriptRoot 'local-profile.json'
if (Test-Path -LiteralPath $meetingProfilePath) {
    $meetingProfile = Get-Content -LiteralPath $meetingProfilePath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($setting in $meetingProfile.PSObject.Properties) {
        if (-not [Environment]::GetEnvironmentVariable($setting.Name, 'Process')) {
            [Environment]::SetEnvironmentVariable($setting.Name, [string]$setting.Value, 'Process')
        }
    }
}
$env:HF_HUB_OFFLINE = '1'
$env:HF_HUB_DISABLE_TELEMETRY = '1'
$env:PYANNOTE_METRICS_ENABLED = '0'
Write-Host '本地中文会议服务：http://127.0.0.1:8765（按 Ctrl+C 关闭）'
& $servicePython -I -m uvicorn service:app --app-dir $PSScriptRoot --host 127.0.0.1 --port 8765 --no-access-log
