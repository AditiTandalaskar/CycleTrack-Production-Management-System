# Monthly Local MySQL Backup Script for the Production Management System (Windows PowerShell)
# Usage: .\scripts\backup_db.ps1
# Schedule monthly via Windows Task Scheduler.

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
$BackupDir = Join-Path $ProjectRoot "backups"

if (-not (Test-Path $BackupDir)) {
    New-Item -ItemType Directory -Path $BackupDir | Out-Null
}

$EnvFile = Join-Path $ProjectRoot ".env"
if (-not (Test-Path $EnvFile)) {
    Write-Error ".env file not found at $EnvFile. Copy .env.example to .env first."
}

$EnvMap = @{}
Get-Content $EnvFile | ForEach-Object {
    if ($_ -match '^\s*([^#][^=]+)=(.*)$') {
        $EnvMap[$matches[1].Trim()] = $matches[2].Trim()
    }
}

$DbHost = $EnvMap["DB_HOST"]
$DbPort = $EnvMap["DB_PORT"]
$DbName = $EnvMap["DB_NAME"]
$DbUser = $EnvMap["DB_USER"]
$DbPass = $EnvMap["DB_PASSWORD"]

$Timestamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$OutFile = Join-Path $BackupDir "${DbName}_${Timestamp}.sql"

# Locate mysqldump in PATH or standard MySQL Server 8.0 install folder
$Mysqldump = Get-Command mysqldump -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $Mysqldump) {
    $DefaultPath = "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqldump.exe"
    if (Test-Path $DefaultPath) {
        $Mysqldump = $DefaultPath
    } else {
        Write-Error "mysqldump.exe not found. Add MySQL Server bin directory to Windows PATH."
    }
}

$env:MYSQL_PWD = $DbPass
try {
    & $Mysqldump --host=$DbHost --port=$DbPort --user=$DbUser --single-transaction --routines --triggers $DbName | Out-File -FilePath $OutFile -Encoding utf8
    Write-Host "Backup completed successfully: $OutFile"

    # Optional retention cleanup: keep backups for 18 months (~550 days)
    Get-ChildItem -Path $BackupDir -Filter "*.sql" | Where-Object {
        $_.LastWriteTime -lt (Get-Date).AddDays(-550)
    } | Remove-Item -Force
} finally {
    Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
}
