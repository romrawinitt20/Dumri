#!/usr/bin/env node
/**
 * Installs the mandatory DUMRI 4-Pillar Security Gate as `.git/hooks/pre-push`.
 * Safely skips when `.git/hooks` does not exist (e.g., inside EAS cloud build tarballs).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const hooksDir = path.join(ROOT, '.git', 'hooks');

if (!fs.existsSync(hooksDir)) {
  console.log('[install-git-hooks] No .git/hooks directory found — skipping.');
  process.exit(0);
}

const hookPath = path.join(hooksDir, 'pre-push');
const hookScript = `#!/bin/sh
# DUMRI Mandatory 4-Pillar Security & Founder-Rule Gate before git push (v7.55)
REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
echo "[DUMRI Security Gate] Running mandatory 4-pillar pre-push verification..."
node "$REPO_ROOT/scripts/security-gate.mjs" --pre-push
STATUS=$?
if [ $STATUS -ne 0 ]; then
  echo "[DUMRI Security Gate] PUSH BLOCKED: Fix security/rule violations before pushing."
  exit 1
fi
exit 0
`;

fs.writeFileSync(hookPath, hookScript, { encoding: 'utf8', mode: 0o755 });
try {
  fs.chmodSync(hookPath, 0o755);
} catch {}

console.log(`[install-git-hooks] Installed mandatory pre-push hook -> ${hookPath}`);
