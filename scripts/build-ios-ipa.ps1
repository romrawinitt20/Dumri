param(
  [ValidateSet("register-device", "test", "production", "submit")]
  [string]$Mode = "test",

  [ValidateSet("customer", "rider", "merchant", "admin", "all")]
  [string]$App = "customer"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

Write-Host ""
Write-Host "==============================================================" -ForegroundColor Yellow
Write-Host "  DUMRI iOS (.ipa) Cloud Builder & Device Installer (Windows)" -ForegroundColor Yellow
Write-Host "  Mode: $Mode | Target App: $App" -ForegroundColor Cyan
Write-Host "==============================================================" -ForegroundColor Yellow

# Step 0: Register physical iPhone UDID for internal Ad-Hoc .ipa installation
if ($Mode -eq "register-device") {
  Write-Host ""
  Write-Host "[ขั้นตอนลงทะเบียนเครื่อง iPhone เทส]" -ForegroundColor Green
  Write-Host "ระบบจะสร้าง QR Code และลิงก์ให้เปิดใน Safari บนเครื่อง iPhone ที่ต้องการลงแอปเทส (ทำครั้งเดียวต่อเครื่อง)"
  eas device:create
  exit $LASTEXITCODE
}

# Pre-flight check: ensure all 8 icons are 24-bit RGB without alpha + TypeScript passes
Write-Host "[1/2] ตรวจสอบความพร้อมไฟล์ iOS (ไอคอน 24-bit RGB, Privacy Manifest, Apple ID & TypeScript)..." -ForegroundColor Cyan
node "$RepoRoot\test_v744_ios_readiness_and_apple_login.js"
if ($LASTEXITCODE -ne 0) {
  throw "การตรวจสอบไฟล์เตรียม iOS ไม่ผ่าน กรุณาตรวจสอบข้อความด้านบน"
}

npx tsc --noEmit
if ($LASTEXITCODE -ne 0) {
  throw "TypeScript ตรวจพบข้อผิดพลาด กรุณาแก้ไขก่อนสั่งบิลด์ .ipa"
}

$Targets = if ($App -eq "all") { @("customer", "rider", "merchant", "admin") } else { @($App) }

$TestProfileMap = @{
  "customer" = "preview"
  "rider"    = "preview-rider"
  "merchant" = "preview-merchant"
  "admin"    = "preview-admin"
}

$ProdProfileMap = @{
  "customer" = "production"
  "rider"    = "production-rider"
  "merchant" = "production-merchant"
  "admin"    = "production-admin"
}

Write-Host "[2/2] เริ่มดำเนินการกับ EAS Cloud สำหรับ iOS ($($Targets -join ', '))..." -ForegroundColor Green

foreach ($Variant in $Targets) {
  $env:APP_VARIANT = $Variant
  $env:EXPO_PUBLIC_APP_VARIANT = $Variant

  if ($Mode -eq "test") {
    $Profile = $TestProfileMap[$Variant]
    Write-Host ""
    Write-Host ">>> กำลังบิลด์ตัวเทสลงเครื่อง iPhone จริง (Internal Ad-Hoc .ipa): $Variant (profile: $Profile)" -ForegroundColor Yellow
    Write-Host "    เมื่อบิลด์เสร็จ EAS จะแสดง QR Code และลิงก์ให้สแกนติดตั้งลงเครื่อง iPhone ได้ทันทีโดยไม่ต้องรอ Apple ตรวจ!" -ForegroundColor DarkGray
    eas build --platform ios --profile $Profile
  }
  elseif ($Mode -eq "production") {
    $Profile = $ProdProfileMap[$Variant]
    Write-Host ""
    Write-Host ">>> กำลังบิลด์ไฟล์จริงขึ้น TestFlight / App Store (.ipa): $Variant (profile: $Profile)" -ForegroundColor Yellow
    eas build --platform ios --profile $Profile
  }
  elseif ($Mode -eq "submit") {
    $Profile = $ProdProfileMap[$Variant]
    Write-Host ""
    Write-Host ">>> กำลังส่งไฟล์ .ipa ล่าสุดขึ้น TestFlight / App Store Connect: $Variant (profile: $Profile)" -ForegroundColor Yellow
    eas submit --platform ios --profile $Profile
  }

  if ($LASTEXITCODE -ne 0) {
    throw "คำสั่ง EAS ล้มเหลวสำหรับแอป $Variant (exit code $LASTEXITCODE)"
  }
}

Write-Host ""
Write-Host "ดำเนินการครบถ้วนเรียบร้อยแล้ว!" -ForegroundColor Green
