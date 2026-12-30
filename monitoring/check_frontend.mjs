#!/usr/bin/env node
// Production browser/asset check for CuteDSL. Always emits one JSON document;
// callers inspect `ok` instead of relying on process exit status.

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanTargets, shouldIgnoreBrowserMessage } from './scan_targets.mjs';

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

const firstParty = (url) => {
  try {
    const host = new URL(url).hostname;
    return host === 'cutedsl.cc' || host === 'www.cutedsl.cc' || host === 'appstatic.app.nz';
  } catch {
    return false;
  }
};
const shouldIgnore = shouldIgnoreBrowserMessage;

async function scan(browser, base, target) {
  const viewport = target.viewport || { width: 1365, height: 900 };
  const context = await browser.newContext({ viewport });
  const errors = [];

  const add = (kind, message, extra = {}, locationUrl = '') => {
    if (errors.length < 20 && !shouldIgnore(message, locationUrl)) {
      errors.push({ kind, message: message.slice(0, 1000), ...extra });
    }
  };
  try {
    return await scanPage(await context.newPage(), base, target, viewport);
  } finally {
    await context.close();
  }
}

async function scanPage(page, base, target, viewport) {
  page.on('pageerror', (error) => add('pageerror', error.message, { stack: error.stack?.slice(0, 2000) || '' }));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      add('console.error', message.text(), {}, message.location()?.url || '');
    }
  });
  page.on('requestfailed', (request) => {
    if (!firstParty(request.url())) return;
    add('requestfailed', `${request.url()} ${request.failure()?.errorText || ''}`, { url: request.url() });
  });
  page.on('response', (response) => {
    if (!firstParty(response.url())) return;
    const status = response.status();
    const isAsset = response.url().includes('/cutedsl/static/');
    if (status >= 500 || (isAsset && status >= 400)) {
      add('http', `HTTP ${status} ${response.url()}`, { url: response.url(), status });
    }
  });

  let status = 0;
  let title = '';
  let navigationError = '';
  let applicationError = false;
  const started = Date.now();
  try {
    const separator = target.path.includes('?') ? '&' : '?';
    const url = `${base.replace(/\/$/, '')}${target.path}${separator}monitor_check=${Date.now()}`;
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    status = response?.status() || 0;
    if (status !== 200) add('navigation_http', `HTTP ${status || 'no response'} ${url}`, { status, url });
    await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => {});
    await page.waitForTimeout(target.settleMs || 1500);
    title = await page.title();
    const body = await page.locator('body').innerText({ timeout: 3000 }).catch(() => '');
    applicationError = /Application error:\s*a client-side exception/i.test(body);
    if (applicationError) add('application_error', 'Next.js client-side exception page rendered');
    if (!title.trim()) add('empty_title', 'Document title is empty after hydration');
  } catch (error) {
    navigationError = error instanceof Error ? error.message : String(error);
    add('navigation', navigationError);
  }

  return {
    path: target.path,
    viewport,
    status,
    title,
    applicationError,
    navigationError,
    durationMs: Date.now() - started,
    errors,
    ok: status === 200 && Boolean(title.trim()) && !applicationError && errors.length === 0,
  };
}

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
