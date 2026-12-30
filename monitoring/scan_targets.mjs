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
