import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const MAX_JS_CHUNK_BYTES = 500 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const REQUIRED_PUBLIC_ASSETS = [
  'favicon.svg',
  'favicon.ico',
  'apple-touch-icon.png',
  'manifest.webmanifest',
  'robots.txt',
  'sitemap.xml',
  'og-default.png',
];

const REQUIRED_SECURITY_HEADERS = [
  'Content-Security-Policy',
  'Strict-Transport-Security',
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Permissions-Policy',
];

const REQUIRED_API_HEADERS = [
  'Strict-Transport-Security',
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Permissions-Policy',
];

const REQUIRED_REWRITE_EXCLUSIONS = [
  'api/',
  'assets/',
  'avatars/',
  'favicon\\.ico',
  'favicon\\.svg',
  'apple-touch-icon\\.png',
  'manifest\\.webmanifest',
  'robots\\.txt',
  'sitemap\\.xml',
  'og-default\\.png',
];

const DISALLOWED_FONT_SUBSETS = ['cyrillic', 'greek', 'vietnamese', 'latin-ext'];

/**
 * @typedef {{ name: string; status: 'PASS' | 'FAIL' | 'SKIP'; detail: string }} CheckResult
 */

/** @type {CheckResult[]} */
const results = [];

/**
 * @param {string} name
 * @param {'PASS' | 'FAIL' | 'SKIP'} status
 * @param {string} detail
 */
function record(name, status, detail) {
  results.push({ name, status, detail });
}

/**
 * @param {string} name
 * @param {() => string} fn
 */
function runCheck(name, fn) {
  try {
    const detail = fn();
    record(name, 'PASS', detail);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    record(name, 'FAIL', msg);
  }
}

/**
 * @param {string} name
 * @param {string} command
 * @param {string[]} args
 */
function runSubprocessCheck(name, command, args) {
  const startedAt = Date.now();
  const res = spawnSync(command, args, {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: 'pipe',
  });
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  if (res.status === 0) {
    record(name, 'PASS', `${command} ${args.join(' ')} (${elapsedSec}s)`);
    return;
  }
  const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim().split('\n');
  const tail = combined.slice(-5).join(' | ') || `exit code ${String(res.status)}`;
  record(name, 'FAIL', `${command} ${args.join(' ')} failed (${elapsedSec}s): ${tail}`);
}

/**
 * @param {Uint8Array} bytes
 * @param {number} expectedWidth
 * @param {number} expectedHeight
 */
function assertPngDimensions(bytes, expectedWidth, expectedHeight) {
  if (bytes.byteLength < 24) {
    throw new Error(`PNG file too small (${bytes.byteLength} bytes)`);
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      throw new Error('Invalid PNG signature');
    }
  }
  const ihdr = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (ihdr !== 'IHDR') {
    throw new Error(`Expected IHDR chunk, found ${ihdr}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (width !== expectedWidth || height !== expectedHeight) {
    throw new Error(`Expected ${expectedWidth}x${expectedHeight}, got ${width}x${height}`);
  }
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function printUsage() {
  console.log('Usage: node scripts/verifyProdReadiness.mjs [--skip-commands]');
  console.log('  --skip-commands  Skip running typecheck, lint, format:check, vitest, and build');
}

function printSummaryTable() {
  const nameWidth = Math.max(24, ...results.map((r) => r.name.length));
  const statusWidth = 6;
  const line = `${'-'.repeat(nameWidth + 2)}+${'-'.repeat(statusWidth + 2)}+${'-'.repeat(60)}`;

  console.log('\n=== CHESS WRAPPED — PRODUCTION READINESS SUMMARY ===');
  console.log(line);
  console.log(`${'Check'.padEnd(nameWidth)} | ${'Status'.padEnd(statusWidth)} | Details`);
  console.log(line);
  for (const row of results) {
    console.log(
      `${row.name.padEnd(nameWidth)} | ${row.status.padEnd(statusWidth)} | ${row.detail}`,
    );
  }
  console.log(line);

  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  const skipped = results.filter((r) => r.status === 'SKIP').length;
  console.log(`Totals: ${passed} PASS, ${failed} FAIL, ${skipped} SKIP\n`);
}

function printStagingChecklist() {
  console.log('=== LIVE STAGING VERIFICATION CHECKLIST (POST-DEPLOY PREVIEW URL) ===');
  const items = [
    '[ ] 1. Health & Security Headers: GET https://<preview>/api/health returns 200 { ok: true, cacheConfigured: true } and / + /api/* serve HSTS, CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy.',
    '[ ] 2. Upstash Cache Hit Probe: Request GET /api/wrapped?cc=<handle>&y=<year> twice; confirm 1st is MISS and 2nd returns X-Chess-Wrapped-Cache: HIT.',
    '[ ] 3. Social OG Debuggers: Verify GET /api/og?cc=<handle>&y=<year> returns image/png (1200x630), then test shared URLs in X (Twitter) Card Validator, Discord embed, LinkedIn Post Inspector, and Slack unfurler.',
    '[ ] 4. Concurrent Load & Rate Limit Probe: Fire concurrent /api/wrapped requests for distinct handles to confirm zero cross-request leakage and verify 429 + Retry-After enforcement past burst threshold.',
    '[ ] 5. Lighthouse Audit: Run Lighthouse (mobile & desktop) on preview URL; verify >= 90 Performance, 100 Accessibility, 100 Best Practices, and 100 SEO.',
    '[ ] 6. Responsive Viewport Sweep: Manually verify Home, Story, Bento Studio, Rivalry, Privacy/Terms modals, and PNG exports at 320px, 375px, 768px, and 1440px widths.',
  ];
  for (const item of items) {
    console.log(item);
  }
  console.log('');
}

function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    printUsage();
    return;
  }

  const skipCommands = args.has('--skip-commands');

  if (skipCommands) {
    for (const gateName of [
      'Command: npm run typecheck',
      'Command: npm run lint',
      'Command: npm run format:check',
      'Command: p3-production-readiness',
      'Command: npm run build',
    ]) {
      record(gateName, 'SKIP', 'Skipped via --skip-commands');
    }
  } else {
    runSubprocessCheck('Command: npm run typecheck', 'npm', ['run', 'typecheck']);
    runSubprocessCheck('Command: npm run lint', 'npm', ['run', 'lint']);
    runSubprocessCheck('Command: npm run format:check', 'npm', ['run', 'format:check']);
    runSubprocessCheck('Command: p3-production-readiness', 'npx', [
      'vitest',
      'run',
      'tests/p3-production-readiness.test.ts',
    ]);
    runSubprocessCheck('Command: npm run build', 'npm', ['run', 'build']);
  }

  runCheck('Build: dist/index.html & fonts', () => {
    const distHtmlPath = path.join(ROOT_DIR, 'dist', 'index.html');
    if (!fs.existsSync(distHtmlPath)) {
      throw new Error('dist/index.html missing — run npm run build first');
    }
    const html = fs.readFileSync(distHtmlPath, 'utf8');
    if (html.includes('fonts.googleapis.com') || html.includes('fonts.gstatic.com')) {
      throw new Error('Found disallowed Google Fonts CDN link in dist/index.html');
    }
    return 'dist/index.html present with zero Google Fonts CDN references';
  });

  runCheck('Build: dist/assets JS chunk < 500 KB', () => {
    const assetsDir = path.join(ROOT_DIR, 'dist', 'assets');
    if (!fs.existsSync(assetsDir)) {
      throw new Error('dist/assets missing — run npm run build first');
    }
    const files = fs.readdirSync(assetsDir);
    const jsFiles = files.filter((f) => f.endsWith('.js'));
    if (jsFiles.length === 0) {
      throw new Error('No .js chunks found in dist/assets');
    }
    let largestName = '';
    let largestBytes = 0;
    for (const file of jsFiles) {
      const size = fs.statSync(path.join(assetsDir, file)).size;
      if (size > largestBytes) {
        largestBytes = size;
        largestName = file;
      }
      if (size >= MAX_JS_CHUNK_BYTES) {
        throw new Error(`${file} is ${formatKb(size)} (must be < 500 KB)`);
      }
    }
    const mainEntry = jsFiles.find((f) => /^index-.*\.js$/.test(f)) ?? largestName;
    const mainSize = fs.statSync(path.join(assetsDir, mainEntry)).size;
    return `main=${mainEntry} (${formatKb(mainSize)}), largest=${largestName} (${formatKb(largestBytes)}) across ${jsFiles.length} JS chunks`;
  });

  runCheck('Build: dist/assets latin-only fonts', () => {
    const assetsDir = path.join(ROOT_DIR, 'dist', 'assets');
    if (!fs.existsSync(assetsDir)) {
      throw new Error('dist/assets missing — run npm run build first');
    }
    const fontFiles = fs
      .readdirSync(assetsDir)
      .filter((f) => f.endsWith('.woff') || f.endsWith('.woff2'));
    if (fontFiles.length === 0) {
      throw new Error('No bundled .woff/.woff2 font assets found in dist/assets');
    }
    for (const file of fontFiles) {
      const lower = file.toLowerCase();
      for (const badSubset of DISALLOWED_FONT_SUBSETS) {
        if (lower.includes(badSubset)) {
          throw new Error(`Non-latin font subset bundled in dist/assets: ${file}`);
        }
      }
    }
    return `${fontFiles.length} latin-only font assets verified`;
  });

  runCheck('Config: vercel.json security & runtime', () => {
    const vercelPath = path.join(ROOT_DIR, 'vercel.json');
    const cfg = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));

    if (cfg.functions?.['api/wrapped.ts']?.maxDuration !== 30) {
      throw new Error('vercel.json functions["api/wrapped.ts"].maxDuration must be 30');
    }
    if (
      cfg.functions?.['api/og.ts']?.includeFiles !==
      'node_modules/@fontsource/*/files/*-latin-*.woff'
    ) {
      throw new Error('vercel.json functions["api/og.ts"].includeFiles mismatch');
    }

    const spaRewrite = (cfg.rewrites ?? []).find((r) => r.destination === '/index.html');
    if (!spaRewrite) {
      throw new Error('Missing SPA fallback rewrite to /index.html');
    }
    for (const token of REQUIRED_REWRITE_EXCLUSIONS) {
      if (!spaRewrite.source.includes(token)) {
        throw new Error(`SPA rewrite missing exclusion token: ${token}`);
      }
    }

    const rootHeaders = (cfg.headers ?? []).find((h) => h.source === '/(.*)')?.headers ?? [];
    const rootMap = new Map(rootHeaders.map((h) => [h.key, h.value]));
    for (const key of REQUIRED_SECURITY_HEADERS) {
      if (!rootMap.has(key)) {
        throw new Error(`Missing /(.*) security header: ${key}`);
      }
    }
    const csp = rootMap.get('Content-Security-Policy') ?? '';
    if (csp.includes('fonts.googleapis.com') || csp.includes('fonts.gstatic.com')) {
      throw new Error('CSP still allows external Google Fonts domains');
    }

    const apiHeaders = (cfg.headers ?? []).find((h) => h.source === '/api/(.*)')?.headers ?? [];
    const apiMap = new Map(apiHeaders.map((h) => [h.key, h.value]));
    for (const key of REQUIRED_API_HEADERS) {
      if (!apiMap.has(key)) {
        throw new Error(`Missing /api/(.*) security header: ${key}`);
      }
    }

    return 'functions, SPA exclusions, CSP, and 6 security headers verified';
  });

  runCheck('Assets: public/ & index.html', () => {
    for (const asset of REQUIRED_PUBLIC_ASSETS) {
      const fullPath = path.join(ROOT_DIR, 'public', asset);
      if (!fs.existsSync(fullPath)) {
        throw new Error(`Missing public/${asset}`);
      }
      if (fs.statSync(fullPath).size === 0) {
        throw new Error(`Empty public/${asset}`);
      }
    }

    const ogBytes = new Uint8Array(
      fs.readFileSync(path.join(ROOT_DIR, 'public', 'og-default.png')),
    );
    assertPngDimensions(ogBytes, 1200, 630);

    const legacyJson = path.join(ROOT_DIR, 'public', 'data', 'legends.json');
    if (fs.existsSync(legacyJson)) {
      throw new Error('Legacy duplicate public/data/legends.json must not exist');
    }

    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    if (indexHtml.includes('fonts.googleapis.com') || indexHtml.includes('fonts.gstatic.com')) {
      throw new Error('index.html still references Google Fonts CDN');
    }

    return `${REQUIRED_PUBLIC_ASSETS.length} public assets + 1200x630 og-default.png verified`;
  });

  runCheck('API: handler export contracts', () => {
    for (const file of ['wrapped.ts', 'og.ts', 'health.ts']) {
      const source = fs.readFileSync(path.join(ROOT_DIR, 'api', file), 'utf8');
      if (!/export\s+default\s+\{[\s\S]*async\s+fetch\s*\(/.test(source)) {
        throw new Error(`api/${file} must export default { async fetch(req) }`);
      }
    }
    const avatarSource = fs.readFileSync(path.join(ROOT_DIR, 'api', 'avatar.ts'), 'utf8');
    if (!/runtime\s*:\s*['"]edge['"]/.test(avatarSource)) {
      throw new Error("api/avatar.ts must export config = { runtime: 'edge' }");
    }
    if (!/export\s+default\s+async\s+function/.test(avatarSource)) {
      throw new Error('api/avatar.ts must export a default async handler function');
    }
    return 'wrapped/og/health export { fetch }; avatar exports edge config + handler';
  });

  printSummaryTable();
  printStagingChecklist();

  const hasFailures = results.some((r) => r.status === 'FAIL');
  if (hasFailures) {
    process.exitCode = 1;
  }
}

main();
