param(
  [ValidateSet("customer", "rider", "merchant", "admin")]
  [string]$App = "customer",
  [switch]$Lan
)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

$AppTitleMap = @{
  "customer" = "Dumri (แอปลูกค้า)"
  "rider"    = "Dumri Rider (แอปไรเดอร์)"
  "merchant" = "Dumri Merchant (แอปร้านค้า)"
  "admin"    = "DUMRI BACK (แอปแอดมิน & ผู้ถือหุ้น)"
}

$env:APP_VARIANT = $App
$env:EXPO_PUBLIC_APP_VARIANT = $App

Write-Host ""
Write-Host "==============================================================" -ForegroundColor Yellow
Write-Host "  DUMRI iPhone Live Tester (ฟรี 0 บาท ผ่านแอป Expo Go)" -ForegroundColor Yellow
Write-Host "  แอปที่กำลังเปิดทดสอบ: $($AppTitleMap[$App])" -ForegroundColor Cyan
Write-Host "==============================================================" -ForegroundColor Yellow
Write-Host "ขั้นตอนเอาลงเครื่อง iPhone เทสสด:" -ForegroundColor Green
Write-Host "  1. บนเครื่อง iPhone เปิด App Store โหลดแอป 'Expo Go' (ฟรี)"
Write-Host "  2. รอให้คิวอาร์โค้ด (QR Code) ขึ้นด้านล่าง"
Write-Host "  3. เปิดแอป 'กล้องถ่ายรูป (Camera)' ของ iPhone ส่องที่ QR Code แล้วแตะ 'Open in Expo Go'"
Write-Host ""

if ($Lan) {
  Write-Host "[โหมด Wi-Fi วงเดียวกัน] iPhone กับคอมพิวเตอร์ต้องต่อ Wi-Fi ชื่อเดียวกัน..." -ForegroundColor DarkGray
  npx expo start --lan --clear
} else {
  Write-Host "[โหมด Tunnel ข้ามเครือข่าย] ใช้ได้แม้ iPhone เปิดเน็ตมือถือ 4G/5G คนละวงกับคอม..." -ForegroundColor DarkGray
  npx expo start --tunnel --clear
}
