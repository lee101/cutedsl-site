#!/usr/bin/env node
// Production browser/asset check for CuteDSL. Always emits one JSON document;
// callers inspect `ok` instead of relying on process exit status.

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanTargets, scan } from './scan_targets.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const requireFromFrontend = createRequire(resolve(repo, 'frontend/package.json'));
const { chromium } = requireFromFrontend('playwright');

const args = process.argv.slice(2);
const targetArg = args.indexOf('--targets');
const targetsFile = targetArg >= 0 && args[targetArg + 1]
  ? resolve(args[targetArg + 1])
  : resolve(here, 'frontend_targets.json');
const targets = JSON.parse(readFileSync(targetsFile, 'utf8'));

let browser;
try {
  browser = await chromium.launch({
    headless: true,
    args: ['--disable-features=MediaRouter,DialMediaRouteProvider', '--disable-dev-shm-usage',
      '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--no-first-run'],
  });
  const scans = await scanTargets(browser, targets, scan);
  if (!scans.length) throw new Error('No monitoring targets configured');
  const ok = scans.every((scan) => scan.ok);
  console.log(JSON.stringify({ checkedAt: new Date().toISOString(), ok, scans }, null, 2));
} catch (error) {
  console.log(JSON.stringify({
    checkedAt: new Date().toISOString(),
    ok: false,
    scannerError: error instanceof Error ? error.stack || error.message : String(error),
    scans: [],
  }, null, 2));
} finally {
  if (browser) await browser.close();
}
