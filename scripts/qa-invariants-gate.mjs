#!/usr/bin/env node
/**
 * DUMRI Permanent 6-Pillar Automated QA Invariants Gate (v7.92)
 *
 * Wired into BOTH `scripts/run-all-verifications.mjs` (`npm run verify:all`)
 * and `scripts/security-gate.mjs` (pre-push & pre-OTA) to prevent regressions:
 *
 *  QA Pillar 1 — DB Column & RPC Schema Match (against scripts/db-schema-snapshot.json + supabase/migrations/*.sql)
 *  QA Pillar 2 — Expo Router v58 Navigation Safety (0 href: null / hidden: true, backBehavior="history", all route files declared)
 *  QA Pillar 3 — Sign-Out Cross-Account Cache Isolation (module caches registered in screenCacheRegistry or cleared in AuthContext.signOut)
 *  QA Pillar 4 — iOS Modal Transition Safety (0 nested <Modal>, 0 synchronous dual-<Modal> swaps without switchModalSafely)
 *  QA Pillar 5 — Rule #52 Truthfulness, GP 3/7/10% & Rule #26 3-Consecutive No-Show Guard
 *  QA Pillar 6 — Route & Deep-Link Target Integrity (static router.push/replace/navigate/Redirect + notificationDeepLink targets resolve to app/ files)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function walkFiles(dir, extRe, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (['node_modules', '.git', 'dist', '.expo', '.spannercg'].includes(ent.name)) continue;
      walkFiles(full, extRe, acc);
    } else if (extRe.test(ent.name)) {
      acc.push(full);
    }
  }
  return acc;
}

export function stripCodeComments(src) {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (inSingle) {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) { out += src[++i]; }
      else if (ch === "'") inSingle = false;
      i++;
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) { out += src[++i]; }
      else if (ch === '"') inDouble = false;
      i++;
      continue;
    }
    if (inTemplate) {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) { out += src[++i]; }
      else if (ch === '`') inTemplate = false;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    out += ch;
    i++;
  }
  return out;
}

function loadSchemaIndex(rootDir = ROOT) {
  const snapPath = path.join(rootDir, 'scripts/db-schema-snapshot.json');
  const tables = new Map();
  const rpcs = new Set();

  if (fs.existsSync(snapPath)) {
    const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    for (const [tbl, cols] of Object.entries(snap.tables || {})) {
      tables.set(tbl.toLowerCase(), new Set((cols || []).map((c) => String(c).toLowerCase())));
    }
    for (const fn of snap.rpcs || []) {
      rpcs.add(String(fn).toLowerCase());
    }
  }

  // Augment automatically from supabase/migrations/*.sql so newly added columns/RPCs pass immediately
  const migDir = path.join(rootDir, 'supabase/migrations');
  if (fs.existsSync(migDir)) {
    for (const name of fs.readdirSync(migDir).filter((n) => n.endsWith('.sql')).sort()) {
      const sql = fs.readFileSync(path.join(migDir, name), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/--.*$/gm, '');

      const fnRe = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-zA-Z0-9_]+)\s*\(/gi;
      let fm;
      while ((fm = fnRe.exec(sql)) !== null) {
        rpcs.add(fm[1].toLowerCase());
      }

      const tblRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)\s*\(([\s\S]*?)\)\s*;/gi;
      let tm;
      while ((tm = tblRe.exec(sql)) !== null) {
        const t = tm[1].toLowerCase();
        if (!tables.has(t)) tables.set(t, new Set());
        const set = tables.get(t);
        for (const rawLine of tm[2].split(/\r?\n/)) {
          const m = rawLine.trim().match(/^"?([a-zA-Z_][a-zA-Z0-9_]*)"?\s+[a-zA-Z]/);
          if (!m) continue;
          const col = m[1].toLowerCase();
          if (['constraint', 'primary', 'foreign', 'unique', 'check'].includes(col)) continue;
          set.add(col);
        }
      }

      const alterAddRe = /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?public\.([a-zA-Z0-9_]+)\s+([^;]+);/gi;
      let am;
      while ((am = alterAddRe.exec(sql)) !== null) {
        const t = am[1].toLowerCase();
        if (!tables.has(t)) tables.set(t, new Set());
        const set = tables.get(t);
        const colAddRe = /ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([a-zA-Z_][a-zA-Z0-9_]*)"?/gi;
        let cm;
        while ((cm = colAddRe.exec(am[2])) !== null) {
          set.add(cm[1].toLowerCase());
        }
      }
    }
  }

  return { tables, rpcs };
}

function parseTopLevelSelectCols(selectStr) {
  const cols = [];
  let depth = 0;
  let token = '';
  const flush = () => {
    const clean = token.trim();
    token = '';
    if (!clean || clean === '*') return;
    // Skip nested relation embeds like order_items(...) or merchant_profiles!fk(...)
    if (clean.includes('(') || clean.includes(')')) return;
    // Handle aliases like `alias:real_col`
    const afterAlias = clean.includes(':') ? clean.split(':').slice(1).join(':').trim() : clean;
    // Strip PostgREST cast like `col::text`
    const base = afterAlias.split('::')[0].trim().replace(/^"+|"+$/g, '');
    if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(base)) {
      cols.push(base);
    }
  };
  for (const ch of selectStr) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) { flush(); continue; }
    if (depth === 0) token += ch;
  }
  flush();
  return cols;
}

/**
 * QA Pillar 1 — Verify `.from('table')` columns and `.rpc('fn')` names against schema snapshot + migrations.
 */
export function auditDbSchemaUsage(fileEntries, schemaIndex) {
  const errors = [];
  const { tables, rpcs } = schemaIndex;

  for (const { rel, src } of fileEntries) {
    const clean = stripCodeComments(src);

    // Check .rpc('fn_name')
    const rpcRe = /\.rpc\(\s*['"]([a-zA-Z0-9_]+)['"]/g;
    let rm;
    while ((rm = rpcRe.exec(clean)) !== null) {
      const fnName = rm[1];
      if (!rpcs.has(fnName.toLowerCase())) {
        errors.push(`[QA Pillar 1] ${rel}: Unknown RPC "${fnName}" (not in live schema snapshot or migrations)`);
      }
    }

    // Check .from('table') chains (limited to chain slice ending at ';' or next '.from(' / '.rpc(' / blank line break)
    const fromRe = /\.from\(\s*['"]([a-zA-Z0-9_]+)['"]\s*\)/g;
    let fm;
    while ((fm = fromRe.exec(clean)) !== null) {
      const tbl = fm[1];
      const tblCols = tables.get(tbl.toLowerCase());
      if (!tblCols) {
        // Ignore supabase.storage.from('bucket')
        const prefix = clean.slice(Math.max(0, fm.index - 24), fm.index);
        if (/\.storage\s*$/.test(prefix) || /\.storage\.from/.test(prefix)) continue;
        if (['payment-slips', 'delivery-proofs', 'kyc-documents', 'menu-items', 'review-photos', 'avatars', 'shop-banners', 'shop-logos'].includes(tbl)) continue;
        errors.push(`[QA Pillar 1] ${rel}: Unknown table/view "${tbl}"`);
        continue;
      }

      const start = fm.index + fm[0].length;
      const tail = clean.slice(start, Math.min(clean.length, start + 1400));
      const stopMatch = tail.match(/;|\.\s*(?:from|rpc)\s*\(/);
      const chain = stopMatch ? tail.slice(0, stopMatch.index) : tail;

      // .select('...') (literal single/double/template without ${})
      const selRe = /\.select\(\s*(['"`])([\s\S]*?)\1/g;
      let sm;
      while ((sm = selRe.exec(chain)) !== null) {
        const expr = sm[2];
        if (expr.includes('${')) continue;
        for (const col of parseTopLevelSelectCols(expr)) {
          if (!tblCols.has(col.toLowerCase())) {
            errors.push(`[QA Pillar 1] ${rel}: Column "${tbl}.${col}" in .select() does not exist`);
          }
        }
      }

      // .eq/.neq/.gt/.gte/.lt/.lte/.in/.is/.order('col')
      const fltRe = /\.(?:eq|neq|gt|gte|lt|lte|in|is|order)\(\s*['"]([a-zA-Z_][a-zA-Z0-9_]*)['"]/g;
      let flm;
      while ((flm = fltRe.exec(chain)) !== null) {
        const col = flm[1];
        if (!tblCols.has(col.toLowerCase())) {
          errors.push(`[QA Pillar 1] ${rel}: Column "${tbl}.${col}" in filter/order does not exist`);
        }
      }
    }
  }
  return errors;
}

/**
 * QA Pillar 2 — Expo Router v58 Navigation Safety.
 */
export function auditExpoRouterLayouts(layoutEntries, groupRouteFiles) {
  const errors = [];
  for (const { rel, src } of layoutEntries) {
    const clean = stripCodeComments(src);
    if (/\bhref\s*:\s*null\b/.test(clean)) {
      errors.push(`[QA Pillar 2] ${rel}: Forbidden "href: null" (breaks Expo Router v58 navigation)`);
    }
    if (/\bhidden\s*:\s*true\b/.test(clean)) {
      errors.push(`[QA Pillar 2] ${rel}: Forbidden "hidden: true" on Tabs.Screen (breaks Expo Router v58 navigation)`);
    }
    const isTabGroup = /^app\/\((customer|rider|merchant|admin)\)\/_layout\.tsx$/.test(rel);
    if (isTabGroup && /<Tabs\b/.test(clean)) {
      if (!/backBehavior\s*=\s*["']history["']/.test(clean)) {
        errors.push(`[QA Pillar 2] ${rel}: <Tabs> missing backBehavior="history"`);
      }
      const grp = rel.match(/^app\/\(([^)]+)\)\/_layout\.tsx$/)[1];
      const files = groupRouteFiles[grp] || [];
      for (const routeName of files) {
        const declRe = new RegExp(`<Tabs\\.Screen[^>]*name\\s*=\\s*["']${routeName}["']`);
        if (!declRe.test(clean)) {
          errors.push(`[QA Pillar 2] ${rel}: Route file "${routeName}.tsx" is not declared in <Tabs.Screen>`);
        }
      }
    }
  }
  return errors;
}

/**
 * QA Pillar 3 — Sign-Out Cross-Account Cache Isolation.
 */
export function auditScreenCacheIsolation(screenEntries, authContextSrc) {
  const errors = [];
  const hasRegistryCall = /clearAllRegisteredScreenCaches\s*\(/.test(stripCodeComments(authContextSrc || ''));
  if (!hasRegistryCall) {
    errors.push('[QA Pillar 3] src/context/AuthContext.tsx: signOut()/SIGNED_OUT must invoke clearAllRegisteredScreenCaches()');
  }

  for (const { rel, src } of screenEntries) {
    const clean = stripCodeComments(src);
    const cacheVarRe = /^(?:let|const)\s+([a-zA-Z0-9_]*(?:ScreenCache|AuxCache|ActivePromosCache|BootstrapCache|BootCache|TabCache|Cache))\s*(?::[^=]+)?=\s*(?:new\s+Map|null|\{\}|\[\]|undefined)/gm;
    let m;
    const found = [];
    while ((m = cacheVarRe.exec(clean)) !== null) {
      const varName = m[1];
      // Ignore constants like TTL / MAX / CACHE_KEY
      if (/^[A-Z0-9_]+$/.test(varName)) continue;
      found.push(varName);
    }
    if (found.length > 0 && !/\bregisterScreenCacheClearer\s*\(/.test(clean)) {
      errors.push(
        `[QA Pillar 3] ${rel}: Module-level cache (${found.join(', ')}) is not registered with registerScreenCacheClearer()`
      );
    }
  }
  return errors;
}

/**
 * QA Pillar 4 — iOS Modal Transition Safety (0 nested <Modal>, 0 synchronous dual-Modal swaps).
 */
export function auditModalSafety(codeEntries) {
  const errors = [];
  for (const { rel, src } of codeEntries) {
    if (!src.includes('<Modal')) continue;
    const clean = stripCodeComments(src);
    const lines = clean.split(/\r?\n/);

    // Nested <Modal> check
    let depth = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const opens = (line.match(/<Modal\b/g) || []).length;
      const selfCloses = (line.match(/<Modal\b[^>]*\/>/g) || []).length;
      const closes = (line.match(/<\/Modal>/g) || []).length;
      if (opens > selfCloses) {
        if (depth > 0) {
          errors.push(`[QA Pillar 4] ${rel}:${i + 1}: Nested <Modal> tag detected (crashes iOS UIKit presentation)`);
        }
        depth += opens - selfCloses;
      }
      if (closes > 0) depth = Math.max(0, depth - closes);
    }

    // Synchronous dual-<Modal> swap: `setXxxModal...(false)` followed immediately within 2 lines by `setYyyModal...(true)`
    const swapRe = /set([A-Z][a-zA-Z0-9_]*(?:Modal|Dialog|Sheet|Visible)[a-zA-Z0-9_]*)\(\s*false\s*\)\s*;[ \t]*\r?\n[ \t]*set([A-Z][a-zA-Z0-9_]*(?:Modal|Dialog|Sheet|Visible)[a-zA-Z0-9_]*)\(\s*true\s*\)/g;
    let sm;
    while ((sm = swapRe.exec(clean)) !== null) {
      if (sm[1] === sm[2]) continue;
      // Ignore clear false->true switches on the same boolean name or if switchModalSafely wraps it
      const ctxBefore = clean.slice(Math.max(0, sm.index - 80), sm.index);
      if (/switchModalSafely/.test(ctxBefore)) continue;
      const lineNo = clean.slice(0, sm.index).split('\n').length;
      errors.push(
        `[QA Pillar 4] ${rel}:${lineNo}: Synchronous dual-Modal swap (set${sm[1]}(false) -> set${sm[2]}(true)) without switchModalSafely()`
      );
    }
  }
  return errors;
}

/**
 * QA Pillar 5 — Rule #52 Truthfulness, GP 3/7/10% & Rule #26 3-Consecutive No-Show Guard.
 */
export function auditBusinessTruthfulness(codeEntries, opts = {}) {
  const errors = [];
  for (const { rel, src } of codeEntries) {
    const clean = stripCodeComments(src);
    if (/\b(?:gp_percent|gpPercent)\s*\?\?\s*5\b/.test(clean)) {
      errors.push(`[QA Pillar 5] ${rel}: Forbidden GP fallback "?? 5" (Founder rule GP tiers are 3% / 7% / 10%)`);
    }
    if (/ratingBarFill[\s\S]{0,100}width\s*:\s*['"]100%['"]|star\s*===\s*5\s*\?\s*['"]100%['"]/.test(clean)) {
      errors.push(`[QA Pillar 5] ${rel}: Hardcoded fake 100% 5-star rating bar detected (violates Rule #52)`);
    }
  }

  if (opts.rule26Sql !== undefined) {
    if (!opts.rule26Sql.includes('consecutive_no_shows') || !opts.rule26Sql.includes('trg_reset_consecutive_no_shows_on_delivery')) {
      errors.push('[QA Pillar 5] Missing Rule #26 3-consecutive no-show column or delivery reset trigger in SQL migration');
    }
  }
  if (opts.activeJobSrc !== undefined) {
    if (!opts.activeJobSrc.includes('claimRes.phone_banned === true')) {
      errors.push('[QA Pillar 5] app/(rider)/active-job.tsx must gate local banCustomerPhone on claimRes.phone_banned === true');
    }
  }
  return errors;
}

function buildValidRouteSet(rootDir = ROOT) {
  const appDir = path.join(rootDir, 'app');
  const routes = new Set(['/']);
  if (!fs.existsSync(appDir)) return routes;

  for (const full of walkFiles(appDir, /\.(ts|tsx)$/)) {
    let rel = path.relative(appDir, full).replace(/\\/g, '/');
    if (rel.endsWith('_layout.tsx') || rel.endsWith('+not-found.tsx') || rel.endsWith('+html.tsx')) continue;
    rel = rel.replace(/\.(ts|tsx)$/, '');
    if (rel.endsWith('/index')) rel = rel.slice(0, -'/index'.length);
    if (rel === 'index') rel = '';
    const withGroup = `/${rel}`;
    routes.add(withGroup);
    // Also register group-stripped URL alias (e.g. `/(customer)/orders` -> `/orders`)
    const stripped = withGroup.replace(/\/\([^)]+\)/g, '') || '/';
    routes.add(stripped);
  }
  return routes;
}

/**
 * QA Pillar 6 — Static Route & Deep-Link Target Integrity.
 */
export function auditRouteTargets(codeEntries, validRoutes) {
  const errors = [];
  const routeCallRe = /(?:router\.(?:push|replace|navigate)\(\s*|href\s*=\s*|return\s*\{\s*pathname\s*:\s*|pathname\s*:\s*)(['"`])(\/[^'"`\s?$#]+)(?:\?[^'"`]*)?\1/g;

  for (const { rel, src } of codeEntries) {
    const clean = stripCodeComments(src);
    let m;
    while ((m = routeCallRe.exec(clean)) !== null) {
      const rawRoute = m[2].replace(/\/+$/, '') || '/';
      if (rawRoute.includes('${') || rawRoute.includes('[') || rawRoute.startsWith('//')) continue;
      if (/^\/(?:storage|functions|rest|auth\/v1|api\/)/.test(rawRoute)) continue;
      if (!validRoutes.has(rawRoute)) {
        const lineNo = clean.slice(0, m.index).split('\n').length;
        errors.push(`[QA Pillar 6] ${rel}:${lineNo}: Route target "${rawRoute}" does not match any screen in app/`);
      }
    }
  }
  return errors;
}

function main() {
  console.log('=== DUMRI Permanent 6-Pillar QA Invariants Gate (v7.92) ===');

  const appFiles = walkFiles(path.join(ROOT, 'app'), /\.(ts|tsx)$/);
  const srcFiles = walkFiles(path.join(ROOT, 'src'), /\.(ts|tsx)$/);
  const fnFiles = walkFiles(path.join(ROOT, 'supabase/functions'), /\.ts$/);

  const appEntries = appFiles.map((f) => ({ rel: path.relative(ROOT, f).replace(/\\/g, '/'), src: fs.readFileSync(f, 'utf8') }));
  const srcEntries = srcFiles.map((f) => ({ rel: path.relative(ROOT, f).replace(/\\/g, '/'), src: fs.readFileSync(f, 'utf8') }));
  const fnEntries = fnFiles.map((f) => ({ rel: path.relative(ROOT, f).replace(/\\/g, '/'), src: fs.readFileSync(f, 'utf8') }));
  const allCodeEntries = [...appEntries, ...srcEntries];
  const allDbEntries = [...appEntries, ...srcEntries, ...fnEntries];

  const schemaIndex = loadSchemaIndex(ROOT);
  const layoutEntries = appEntries.filter((e) => e.rel.endsWith('/_layout.tsx') || e.rel === 'app/_layout.tsx');

  const groupRouteFiles = {};
  for (const grp of ['customer', 'rider', 'merchant', 'admin']) {
    const dir = path.join(ROOT, `app/(${grp})`);
    if (!fs.existsSync(dir)) continue;
    groupRouteFiles[grp] = fs
      .readdirSync(dir)
      .filter((n) => n.endsWith('.tsx') && n !== '_layout.tsx')
      .map((n) => n.replace(/\.tsx$/, ''));
  }

  const authCtxPath = path.join(ROOT, 'src/context/AuthContext.tsx');
  const authContextSrc = fs.existsSync(authCtxPath) ? fs.readFileSync(authCtxPath, 'utf8') : '';
  const migV790Path = path.join(ROOT, 'supabase/migrations/20261230080000_v790_fk_set_null_and_3_consecutive_no_show_ban.sql');
  const rule26Sql = fs.existsSync(migV790Path) ? fs.readFileSync(migV790Path, 'utf8') : '';
  const activeJobPath = path.join(ROOT, 'app/(rider)/active-job.tsx');
  const activeJobSrc = fs.existsSync(activeJobPath) ? fs.readFileSync(activeJobPath, 'utf8') : '';
  const validRoutes = buildValidRouteSet(ROOT);

  const p1 = auditDbSchemaUsage(allDbEntries, schemaIndex);
  const p2 = auditExpoRouterLayouts(layoutEntries, groupRouteFiles);
  const p3 = auditScreenCacheIsolation(appEntries, authContextSrc);
  const p4 = auditModalSafety(allCodeEntries);
  const p5 = auditBusinessTruthfulness(allCodeEntries, { rule26Sql, activeJobSrc });
  const p6 = auditRouteTargets(allCodeEntries, validRoutes);

  const allErrors = [...p1, ...p2, ...p3, ...p4, ...p5, ...p6];
  if (allErrors.length > 0) {
    console.error(`\n[QA GATE BLOCKED] ${allErrors.length} invariant violation(s) detected:`);
    for (const err of allErrors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(`PASS [QA Pillar 1]: DB schema match verified (${schemaIndex.tables.size} tables/views, ${schemaIndex.rpcs.size} RPCs across ${allDbEntries.length} files)`);
  console.log(`PASS [QA Pillar 2]: Expo Router v58 layouts verified (${layoutEntries.length} layouts, 0 href:null, backBehavior="history")`);
  console.log(`PASS [QA Pillar 3]: Sign-out cross-account cache isolation verified (${appEntries.length} screens)`);
  console.log(`PASS [QA Pillar 4]: iOS Modal transition safety verified (0 nested Modals, 0 unsafe dual swaps)`);
  console.log(`PASS [QA Pillar 5]: Rule #52 truthfulness, GP 3/7/10% & Rule #26 3-consecutive no-show guard verified`);
  console.log(`PASS [QA Pillar 6]: Route & deep-link target integrity verified (${validRoutes.size} valid route aliases)`);
  console.log('=== ALL 6/6 PERMANENT QA INVARIANT PILLARS PASSED ===');
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  main();
}
