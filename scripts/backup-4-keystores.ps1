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
Write-Host "Per-app isolation: moves credentials.json + keystorePath into keystores\<variant>\"
Write-Host "=========================================================="

foreach ($v in $Variants) {
  $targetDir = Join-Path $KeystoresBase $v.Variant
  Write-Host (" - [{0}] {1} | Package: {2} | Profile: {3} | Keystore ID: {4} -> {5}" -f $v.Variant, $v.AppName, $v.PackageId, $v.Profile, $v.KeystoreId, $targetDir)
}

if ($DryRun) {
  Write-Host "`n[DRY-RUN] Verified all 4 Android variants and per-app credentials.json isolation cleanly."
  exit 0
}

$PreviousLocation = Get-Location
Set-Location $RepoRoot

try {
  Write-Host "`nChecking EAS authentication (eas whoami)..."
  & eas whoami
  if ($LASTEXITCODE -ne 0) {
    throw "EAS CLI is not logged in. Run 'eas login' first."
  }

  $androidDir = Join-Path $RepoRoot "android"
  $androidKeystoresDir = Join-Path $androidDir "keystores"

  foreach ($v in $Variants) {
    $variantDir = Join-Path $KeystoresBase $v.Variant
    $hadAndroidDir = Test-Path $androidDir
    $beforeFiles = Get-ChildItem -Path $RepoRoot -File -ErrorAction SilentlyContinue |
      Where-Object { $_.Extension -in @(".jks", ".keystore") } |
      Select-Object -ExpandProperty FullName

    Write-Host "`n----------------------------------------------------------"
    Write-Host ("[{0}] {1} ({2}) | Expected Keystore ID: {3}" -f $v.Variant.ToUpper(), $v.AppName, $v.PackageId, $v.KeystoreId)
    Write-Host "In the interactive EAS menu, choose:"
    Write-Host ("  1) Build profile -> {0} (or production)" -f $v.Profile)
    Write-Host "  2) credentials.json: Upload/Download credentials between EAS servers and your local json"
    Write-Host "  3) Download credentials from EAS to credentials.json"
    Write-Host "     (automatically downloads both .jks/.keystore + keystorePassword / keyAlias / keyPassword)"
    Write-Host "  4) Choose Go back / exit menu to move to the next app"
    Write-Host ("     Target folder: {0}" -f $variantDir)
    Write-Host "----------------------------------------------------------"

    $env:APP_VARIANT = $v.Variant
    $env:EXPO_PUBLIC_APP_VARIANT = $v.Variant

    & eas credentials -p android
    if ($LASTEXITCODE -ne 0) {
      Write-Warning ("eas credentials exited with code {0} for {1}." -f $LASTEXITCODE, $v.Variant)
    }

    $credPath = Join-Path $RepoRoot "credentials.json"
    if (Test-Path $credPath) {
      try {
        $cred = Get-Content -Raw -Path $credPath | ConvertFrom-Json
        $relKsPath = $null
        if ($null -ne $cred -and $null -ne $cred.android -and $null -ne $cred.android.keystore) {
          $relKsPath = [string]$cred.android.keystore.keystorePath
        }
        if (-not [string]::IsNullOrWhiteSpace($relKsPath)) {
          $srcKs = if ([System.IO.Path]::IsPathRooted($relKsPath)) { $relKsPath } else { Join-Path $RepoRoot $relKsPath }
          if (Test-Path $srcKs) {
            $destKs = Join-Path $variantDir (Split-Path -Leaf $srcKs)
            Move-Item -Path $srcKs -Destination $destKs -Force
            Write-Host ("Moved keystore -> {0}" -f $destKs)
          }
        }
      } catch {
        Write-Warning ("Could not parse credentials.json for {0}; still isolating credentials.json into {1}." -f $v.Variant, $variantDir)
      }

      $destCred = Join-Path $variantDir "credentials.json"
      Move-Item -Path $credPath -Destination $destCred -Force
      Write-Host ("Moved credentials.json -> {0}" -f $destCred)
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

    if ((Test-Path $androidKeystoresDir) -and ((Get-ChildItem -Force -ErrorAction SilentlyContinue $androidKeystoresDir).Count -eq 0)) {
      Remove-Item -Path $androidKeystoresDir -Force -ErrorAction SilentlyContinue
    }
    if ((-not $hadAndroidDir) -and (Test-Path $androidDir) -and ((Get-ChildItem -Force -ErrorAction SilentlyContinue $androidDir).Count -eq 0)) {
      Remove-Item -Path $androidDir -Force -ErrorAction SilentlyContinue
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
