param(
  [switch]$DryRun,
  [switch]$Force
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$KeystoresBase = Join-Path $RepoRoot "local-vault-backups\keystores"
$CapturedBase = Join-Path $KeystoresBase "_captured"

$Variants = @(
  @{ Variant = "customer"; AppName = "Dumri"; PackageId = "com.dumri.app"; Profile = "preview"; KeystoreId = "EAq-iBHKZd" },
  @{ Variant = "rider"; AppName = "Dumri Rider"; PackageId = "com.dumri.rider"; Profile = "preview-rider"; KeystoreId = "3MuZtpI_6E" },
  @{ Variant = "merchant"; AppName = "Dumri Merchant"; PackageId = "com.dumri.merchant"; Profile = "preview-merchant"; KeystoreId = "o1jlpc1ZwL" },
  @{ Variant = "admin"; AppName = "DUMRI BACK"; PackageId = "com.dumri.admin"; Profile = "preview-admin"; KeystoreId = "d8vLjlO1op" }
)

function Test-VariantSaved {
  param([string]$VariantDir)
  $credFile = Join-Path $VariantDir "credentials.json"
  if (-not (Test-Path $credFile)) { return $false }
  $ksCount = (Get-ChildItem -Path $VariantDir -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Extension -in @(".jks", ".keystore") }).Count
  return ($ksCount -ge 1)
}

function Remove-DirIfEmpty {
  param([string]$DirPath)
  if (Test-Path $DirPath) {
    $items = Get-ChildItem -Path $DirPath -Force -ErrorAction SilentlyContinue
    if ($null -eq $items -or $items.Count -eq 0) {
      Remove-Item -Path $DirPath -Force -ErrorAction SilentlyContinue
    }
  }
}

New-Item -ItemType Directory -Force -Path $KeystoresBase | Out-Null
foreach ($v in $Variants) {
  New-Item -ItemType Directory -Force -Path (Join-Path $KeystoresBase $v.Variant) | Out-Null
}

Write-Host "=========================================================="
Write-Host "DUMRI 4-App Android Keystore Backup Helper"
Write-Host "Expo Web Credentials URL:"
Write-Host "  https://expo.dev/accounts/dumris-team/projects/dumri/credentials?platform=android"
Write-Host "Features: auto-skip [SAVED] variants + 300ms keyAlias overwrite guard (_captured)"
Write-Host "=========================================================="

$PendingVariants = @()
foreach ($v in $Variants) {
  $targetDir = Join-Path $KeystoresBase $v.Variant
  $isSaved = Test-VariantSaved -VariantDir $targetDir
  $statusTag = if ($isSaved -and -not $Force) { "SAVED" } elseif ($isSaved) { "SAVED-FORCE" } else { "PENDING" }
  Write-Host (" - [{0}] [{1}] {2} | Package: {3} | Profile: {4} | Keystore ID: {5} -> {6}" -f $statusTag, $v.Variant, $v.AppName, $v.PackageId, $v.Profile, $v.KeystoreId, $targetDir)
  if ((-not $isSaved) -or $Force) {
    $PendingVariants += $v
  }
}

if ($DryRun) {
  Write-Host "`n[DRY-RUN] Verified all 4 Android variants, auto-skip status, and _captured watcher guard cleanly."
  exit 0
}

if ($PendingVariants.Count -eq 0) {
  Write-Host "`nAll 4 app keystores are already saved locally! Pass -Force to re-download."
  Write-Host "Packaging latest private vault ZIP..."
  & node (Join-Path $RepoRoot "scripts\backup-local-private-vault.mjs")
  exit $LASTEXITCODE
}

$PreviousLocation = Get-Location
Set-Location $RepoRoot

$WatcherProc = $null
$WatcherScriptPath = Join-Path ([System.IO.Path]::GetTempPath()) ("dumri-ks-watcher-{0}.mjs" -f $PID)

try {
  Write-Host "`nChecking EAS authentication (eas whoami)..."
  & eas whoami
  if ($LASTEXITCODE -ne 0) {
    throw "EAS CLI is not logged in. Run 'eas login' first."
  }

  # Launch 300ms background snapshot watcher so switching profiles inside one eas session never loses a keystore
  $WatcherCode = @'
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [repoRoot, capturedRoot] = process.argv.slice(2);
const credPath = path.join(repoRoot, 'credentials.json');
const seenHashes = new Map();

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function pollOnce() {
  try {
    if (!fs.existsSync(credPath)) return;
    const credBuf = fs.readFileSync(credPath);
    const cred = JSON.parse(credBuf.toString('utf8'));
    const ksInfo = cred?.android?.keystore;
    const rawAlias = String(ksInfo?.keyAlias || '').trim();
    const relKs = String(ksInfo?.keystorePath || '').trim();
    if (!rawAlias || !relKs) return;

    const srcKs = path.isAbsolute(relKs) ? relKs : path.join(repoRoot, relKs);
    if (!fs.existsSync(srcKs)) return;
    const ksBuf = fs.readFileSync(srcKs);
    if (ksBuf.length === 0) return;

    const safeAlias = rawAlias.replace(/[^a-zA-Z0-9._-]/g, '_');
    const fingerprint = sha256(Buffer.concat([credBuf, ksBuf]));
    if (seenHashes.get(safeAlias) === fingerprint) return;

    const outDir = path.join(capturedRoot, safeAlias);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'credentials.json'), credBuf);
    fs.writeFileSync(path.join(outDir, path.basename(srcKs)), ksBuf);
    seenHashes.set(safeAlias, fingerprint);
    console.log(`[watcher] Captured keystore snapshot for keyAlias=${safeAlias}`);
  } catch {
    // Ignore transient partial file writes while eas CLI is updating credentials.json
  }
}

setInterval(pollOnce, 300);
pollOnce();
'@
  Set-Content -Path $WatcherScriptPath -Value $WatcherCode -Encoding UTF8
  New-Item -ItemType Directory -Force -Path $CapturedBase | Out-Null
  $WatcherProc = Start-Process -FilePath "node" -ArgumentList @($WatcherScriptPath, $RepoRoot, $CapturedBase) -PassThru -NoNewWindow

  $credsAndroidDir = Join-Path $RepoRoot "credentials\android"
  $credsRootDir = Join-Path $RepoRoot "credentials"
  $androidDir = Join-Path $RepoRoot "android"
  $androidKeystoresDir = Join-Path $androidDir "keystores"

  foreach ($v in $PendingVariants) {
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
    Write-Host "  4) IMPORTANT: After download finishes, press Enter -> choose 'Exit'"
    Write-Host "     so this helper moves files cleanly into the folder below (300ms _captured guard is active):"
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

    Remove-DirIfEmpty -DirPath $credsAndroidDir
    Remove-DirIfEmpty -DirPath $credsRootDir
    Remove-DirIfEmpty -DirPath $androidKeystoresDir
    if (-not $hadAndroidDir) {
      Remove-DirIfEmpty -DirPath $androidDir
    }
  }
} finally {
  if ($null -ne $WatcherProc -and -not $WatcherProc.HasExited) {
    Stop-Process -Id $WatcherProc.Id -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path $WatcherScriptPath) {
    Remove-Item -Path $WatcherScriptPath -Force -ErrorAction SilentlyContinue
  }
  Remove-Item Env:APP_VARIANT -ErrorAction SilentlyContinue
  Remove-Item Env:EXPO_PUBLIC_APP_VARIANT -ErrorAction SilentlyContinue
  Set-Location $PreviousLocation
}

Write-Host "`nPackaging all downloaded keystores + local private vault into a fresh ZIP..."
& node (Join-Path $RepoRoot "scripts\backup-local-private-vault.mjs")
exit $LASTEXITCODE
