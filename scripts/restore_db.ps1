# Annual Restore Drill & Recovery Script for the Production Management System (Windows PowerShell)
# Usage: .\scripts\restore_db.ps1 -BackupFile ".\backups\production_mgmt_2026-11-01_0900.sql" -TargetDatabase "production_mgmt_restore_test"

param(
    [Parameter(Mandatory=$true)]
    [string]$BackupFile,

    [Parameter(Mandatory=$false)]
    [string]$TargetDatabase = "production_mgmt_restore_test"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $BackupFile)) {
    Write-Error "Backup file not found: $BackupFile"
}

$MysqlExe = Get-Command mysql -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $MysqlExe) {
    $DefaultPath = "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe"
    if (Test-Path $DefaultPath) {
        $MysqlExe = $DefaultPath
    } else {
        Write-Error "mysql.exe not found. Add MySQL Server bin directory to Windows PATH."
    }
}

$AdminUser = Read-Host "Enter MySQL Admin Username (e.g. admin or root for schema creation)"
$SecurePass = Read-Host "Enter MySQL Password" -AsSecureString
$Bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecurePass)
$PlainPass = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($Bstr)

$env:MYSQL_PWD = $PlainPass
try {
    & $MysqlExe -h 127.0.0.1 -u $AdminUser -e "CREATE DATABASE IF NOT EXISTS \`$TargetDatabase\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
    Get-Content $BackupFile -Raw | & $MysqlExe -h 127.0.0.1 -u $AdminUser $TargetDatabase
    Write-Host "Restore completed into database '$TargetDatabase'. Verify row counts in MySQL Workbench."
} finally {
    Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($Bstr)
}
