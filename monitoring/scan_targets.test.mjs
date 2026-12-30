import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scan, scanTargets, shouldIgnoreBrowserMessage } from './scan_targets.mjs';

test('real scanner isolates route errors, reports failed origin assets and closes contexts', async () => {
  let closed = 0;
  const browser = {
    async newContext() {
      const events = {};
      return {
        async close() { closed++; },
        async newPage() {
          return {
            on(name, fn) { events[name] = fn; },
            async goto(url) {
              if (url.includes('/broken?')) {
                events.pageerror(new Error('could not hydrate'));
                events.response({ url: () => 'https://cutedsl.cc/_next/static/page.js', status: () => 404 });
              }
              if (url.includes('/offline?')) throw new Error('offline');
              return { status: () => 200 };
            },
            async waitForLoadState() {},
            async waitForTimeout() {},
            async title() { return 'Studio'; },
            locator() { return { async innerText() { return 'Welcome'; } }; },
          };
        },
      };
    },
  };
  const routes = ['/broken', '/', '/offline'].map(path => ({ path }));
  const results = await scanTargets(browser, { sites: [{ base: 'https://cutedsl.cc', routes }] }, scan);
  assert.deepEqual(results.map(r => r.ok), [false, true, false]);
  assert.deepEqual(results.map(r => r.errors.map(e => e.kind)), [['pageerror', 'http'], [], ['navigation']]);
  assert.equal(closed, 3);
});

test('slow production routes run in bounded waves rather than exceeding 240s serially', async () => {
  const targets = JSON.parse(readFileSync(new URL('./frontend_targets.json', import.meta.url)));
  let active = 0;
  let maximum = 0;
  let wave = 0;
  const pending = new Set();
  const resultsPromise = scanTargets({}, targets, async (_browser, base, target) => {
    maximum = Math.max(maximum, ++active);
    await new Promise((resolve) => pending.add(resolve));
    active--;
    return { base, path: target.path, ok: target.path !== '/gallery' };
  });
  while (pending.size) {
    wave++;
    const batch = [...pending];
    pending.clear();
    batch.forEach((resolve) => resolve());
    await new Promise((resolve) => setImmediate(resolve));
  }
  const results = await resultsPromise;
  assert.equal(maximum, 3);
  // Each route can spend 45s navigating + 12s waiting for idle + 1.5s settling.
  assert.ok(wave * 58_500 < 240_000);
  assert.equal(wave, 3);
  assert.deepEqual(results.map((result) => result.path), targets.sites.flatMap((site) => site.routes.map((target) => target.path)));
  assert.equal(results.find((result) => result.path === '/gallery').ok, false);
});

test('initial scan wave does not schedule duplicate homepage viewports concurrently', () => {
  const targets = JSON.parse(readFileSync(new URL('./frontend_targets.json', import.meta.url)));
  const firstWavePaths = targets.sites.flatMap((site) => site.routes.map((target) => target.path)).slice(0, 3);
  assert.equal(firstWavePaths.filter((path) => path === '/').length, 1);
});

test('empty target lists finish and scanner failures propagate', async () => {
  assert.deepEqual(await scanTargets({}, { sites: [] }, () => assert.fail()), []);
  await assert.rejects(scanTargets({}, { sites: [{ base: 'example', routes: [{}] }] }, async () => {
    throw new Error('browser disconnected');
  }), /browser disconnected/);
});

test('ignores third-party Google AdSense report-only CSP and rum noise without hiding real errors', () => {
  assert.equal(
    shouldIgnoreBrowserMessage(
      'Framing \'https://www.google.com/\' violates the following report-only Content Security Policy directive: "frame-ancestors \'self\'". The violation has been logged, but no further action has been taken.\n',
    ),
    true,
  );
  assert.equal(
    shouldIgnoreBrowserMessage(
      'Error: carr\n    at Tc (https://pagead2.googlesyndication.com/pagead/js/rum.js?fcd=true:47:220)',
    ),
    true,
  );
  assert.equal(
    shouldIgnoreBrowserMessage(
      'Framing \'https://cutedsl.cc/\' violates the following report-only Content Security Policy directive: "frame-ancestors \'self\'".',
    ),
    false,
  );
  assert.equal(
    shouldIgnoreBrowserMessage(
      'Framing \'https://www.google.com/\' violates the following Content Security Policy directive: "frame-ancestors \'self\'".',
    ),
    false,
  );
  assert.equal(
    shouldIgnoreBrowserMessage('TypeError: Cannot read properties of undefined (reading \'map\')'),
    false,
  );
});

test('ignores third-party Google Funding Choices CORS and paired resource errors without hiding first-party failures', () => {
  const fundingChoicesUrl = 'https://fundingchoicesmessages.google.com/el/synthetic-test';
  assert.equal(
    shouldIgnoreBrowserMessage(
      `Access to XMLHttpRequest at '${fundingChoicesUrl}' from origin 'https://cutedsl.cc' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.`,
    ),
    true,
  );
  assert.equal(
    shouldIgnoreBrowserMessage('Failed to load resource: net::ERR_FAILED', fundingChoicesUrl),
    true,
  );
  assert.equal(
    shouldIgnoreBrowserMessage('Failed to load resource: net::ERR_FAILED', 'https://cutedsl.cc/api/pricing'),
    false,
  );
  assert.equal(
    shouldIgnoreBrowserMessage('Failed to load resource: net::ERR_FAILED', 'https://appstatic.app.nz/cutedsl/static/_next/static/chunks/app.js'),
    false,
  );
  assert.equal(
    shouldIgnoreBrowserMessage('Failed to load resource: net::ERR_FAILED'),
    false,
  );
});

test('first-party resource names and lookalike domains are not ad hosts', () => {
  for (const url of ['https://cutedsl.cc/analytics/googlesyndication.com',
    'https://googlesyndication.com.invalid/widget.js', 'https://cutedsl.cc/?utm=doubleclick']) {
    assert.equal(shouldIgnoreBrowserMessage('Failed to load resource', url), false);
    assert.equal(shouldIgnoreBrowserMessage('HTTP 500 ' + url), false);
  }
});
