export const IGNORED_BROWSER_MESSAGES = [
  /ERR_ABORTED/i,
  /ERR_BLOCKED_BY_CLIENT/i,
  /ResizeObserver loop/i,
  /favicon\.ico/i,
  /https?:\/\/(?:[\w-]+\.)*(?:google-analytics\.com|googletagmanager\.com|doubleclick\.net|googlesyndication\.com|adtrafficquality\.google|fundingchoicesmessages\.google\.com)(?=[:/\s]|$)/i,
  /^Framing 'https:\/\/(?:www\.)?google\.com\/' violates the following report-only Content Security Policy directive:/i,
  /Unable to download payment manifest/i,
];

export const shouldIgnoreBrowserMessage = (text, locationUrl = '') => {
  const message = String(text || '');
  let origin = '';
  if (locationUrl) {
    try {
      origin = new URL(locationUrl).origin;
    } catch {
      // Inline scripts can have non-URL locations.
    }
  }
  return IGNORED_BROWSER_MESSAGES.some((pattern) => pattern.test(message) || pattern.test(origin));
};

// Bound browser load while keeping slow routes within the monitor's 240s budget.
export async function scanTargets(browser, targets, scan) {
  const jobs = targets.sites.flatMap((site) => site.routes.map((target) => ({ base: site.base, target })));
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, async () => {
    while (next < jobs.length) {
      const index = next++;
      const { base, target } = jobs[index];
      results[index] = await scan(browser, base, target);
    }
  }));
  return results;
}

const firstParty = (url) => {
  try {
    const host = new URL(url).hostname;
    return host === 'cutedsl.cc' || host === 'www.cutedsl.cc' || host === 'appstatic.app.nz';
  } catch {
    return false;
  }
};

export async function scan(browser, base, target) {
  const viewport = target.viewport || { width: 1365, height: 900 };
  const context = await browser.newContext({ viewport });
  try {
    return await scanPage(await context.newPage(), base, target, viewport);
  } finally {
    await context.close();
  }
}

async function scanPage(page, base, target, viewport) {
  const errors = [];

  const add = (kind, message, extra = {}, locationUrl = '') => {
    if (errors.length < 20 && !shouldIgnoreBrowserMessage(message, locationUrl)) {
      errors.push({ kind, message: message.slice(0, 1000), ...extra });
    }
  };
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
    const path = new URL(response.url()).pathname;
    const isAsset = path.startsWith('/cutedsl/static/') || path.startsWith('/_next/static/');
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
