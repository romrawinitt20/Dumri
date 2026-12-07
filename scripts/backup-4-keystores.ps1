param(
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$KeystoresBase = Join-Path $RepoRoot "local-vault-backups\keystores"

$Variants = @(
  @{ Variant = "customer"; AppName = "Dumri"; PackageId = "com.dumri.app"; Profile = "preview"; KeystoreId = "EAq-iBHKZd" },
  @{ Variant = "rider"; AppName = "Dumri Rider"; PackageId = "com.dumri.rider"; Profile = "preview-rider"; KeystoreId = "3MuZtpI_6E" },
  @{ Variant = "merchant"; AppName = "Dumri Merchant"; PackageId = "com.dumri.merchant"; Profile = "preview-merchant"; KeystoreId = "o1jlpc1ZwL" },
  @{ Variant = "admin"; AppName = "DUMRI BACK"; PackageId = "com.dumri.admin"; Profile = "preview-admin"; KeystoreId = "d8vLjlO1op" }
)

New-Item -ItemType Directory -Force -Path $KeystoresBase | Out-Null
foreach ($v in $Variants) {
  New-Item -ItemType Directory -Force -Path (Join-Path $KeystoresBase $v.Variant) | Out-Null
}

Write-Host "=========================================================="
Write-Host "DUMRI 4-App Android Keystore Backup Helper"
Write-Host "Expo Web Credentials URL:"
Write-Host "  https://expo.dev/accounts/dumris-team/projects/dumri/credentials?platform=android"
Write-Host "=========================================================="

foreach ($v in $Variants) {
  $targetDir = Join-Path $KeystoresBase $v.Variant
  Write-Host (" - [{0}] {1} | Package: {2} | Profile: {3} | Keystore ID: {4} -> {5}" -f $v.Variant, $v.AppName, $v.PackageId, $v.Profile, $v.KeystoreId, $targetDir)
}

if ($DryRun) {
  Write-Host "`n[DRY-RUN] Verified all 4 Android variants and keystore directories cleanly."
  exit 0
}

$PreviousLocation = Get-Location
Set-Location $RepoRoot

try {
  Write-Host "`nChecking EAS authentication (eas whoami)..."
  & eas whoami
  if ($LASTEXITCODE -ne 0) {
    throw "EAS CLI is not logged in. Run 'eas login' first or download all 4 keystores from Expo Web Dashboard."
  }

  foreach ($v in $Variants) {
    $variantDir = Join-Path $KeystoresBase $v.Variant
    $beforeFiles = Get-ChildItem -Path $RepoRoot -File -ErrorAction SilentlyContinue |
      Where-Object { $_.Extension -in @(".jks", ".keystore") } |
      Select-Object -ExpandProperty FullName

    Write-Host "`n----------------------------------------------------------"
    Write-Host ("[{0}] {1} ({2}) | Expected Keystore ID: {3}" -f $v.Variant.ToUpper(), $v.AppName, $v.PackageId, $v.KeystoreId)
    Write-Host "In the interactive EAS menu, choose:"
    Write-Host ("  1) Build profile -> {0} (or production)" -f $v.Profile)
    Write-Host "  2) Keystore: Manage everything needed to build your project"
    Write-Host "  3) Download existing keystore"
    Write-Host "  4) Also write down Keystore password, Key alias, and Key password into 2FA Google Drive"
    Write-Host ("     Target folder: {0}" -f $variantDir)
    Write-Host "----------------------------------------------------------"

    $env:APP_VARIANT = $v.Variant
    $env:EXPO_PUBLIC_APP_VARIANT = $v.Variant

    & eas credentials -p android
    if ($LASTEXITCODE -ne 0) {
      Write-Warning ("eas credentials exited with code {0} for {1}." -f $LASTEXITCODE, $v.Variant)
    }

    $afterFiles = Get-ChildItem -Path $RepoRoot -File -ErrorAction SilentlyContinue |
      Where-Object { $_.Extension -in @(".jks", ".keystore") }
    foreach ($file in $afterFiles) {
      if ($beforeFiles -notcontains $file.FullName) {
        $destPath = Join-Path $variantDir $file.Name
        Move-Item -Path $file.FullName -Destination $destPath -Force
        Write-Host ("Moved downloaded keystore -> {0}" -f $destPath)
      }
    }
  }
} finally {
  Remove-Item Env:APP_VARIANT -ErrorAction SilentlyContinue
  Remove-Item Env:EXPO_PUBLIC_APP_VARIANT -ErrorAction SilentlyContinue
  Set-Location $PreviousLocation
}

Write-Host "`nPackaging all downloaded keystores + local private vault into a fresh ZIP..."
& node (Join-Path $RepoRoot "scripts\backup-local-private-vault.mjs")
exit $LASTEXITCODE
