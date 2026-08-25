/*
 * Loads the live Experience Cloud site as an unauthenticated visitor and
 * reports whether the embedded messaging client rendered.
 *
 * Usage:
 *   node scripts/check-guest-agent.mjs
 */
import { chromium } from '../force-app/main/default/uiBundles/externalReact/node_modules/playwright/index.mjs';

const SITE_URL =
  'https://orgfarm-a1b711943a-dev-ed.develop.my.site.com/externalreact/';

const browser = await chromium.launch();
const page = await browser.newPage();

const consoleErrors = [];
const failedRequests = [];

page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('requestfailed', (request) => {
  failedRequests.push(`${request.url()} — ${request.failure()?.errorText}`);
});

await page.goto(SITE_URL, { waitUntil: 'domcontentloaded', timeout: 90_000 });
await page.waitForTimeout(20_000);

const report = await page.evaluate(() => {
  const section = document.querySelector('[aria-labelledby="org-license-agent-title"]');
  const bootstrap = window.embeddedservice_bootstrap;
  return {
    sectionPresent: Boolean(section),
    bootstrapLoaded: Boolean(bootstrap),
    displayMode: bootstrap?.settings?.displayMode ?? null,
    hasTargetElement: Boolean(bootstrap?.settings?.targetElement),
    messagingContainer: Boolean(document.querySelector('#embedded-messaging')),
    inlineClass: Boolean(
      document.querySelector('.embedded-messaging-inline, .embeddedMessagingFrameInline')
    ),
    iframeCount: document.querySelectorAll('iframe').length,
    stillLoading: Boolean(document.querySelector('[aria-label="Loading Org License Assistant"]')),
    errorAlertVisible: Boolean(
      [...document.querySelectorAll('[role="alert"]')].some((node) =>
        node.textContent?.includes('Assistant unavailable')
      )
    ),
  };
});

console.log('GUEST RENDER REPORT');
console.log(JSON.stringify(report, null, 2));
console.log('\nCONSOLE ERRORS:', consoleErrors.length);
consoleErrors.slice(0, 15).forEach((text) => console.log(' -', text.slice(0, 300)));
console.log('\nFAILED REQUESTS:', failedRequests.length);
failedRequests.slice(0, 15).forEach((text) => console.log(' -', text.slice(0, 300)));

await page.screenshot({ path: 'scripts/guest-agent.png', fullPage: true });
await browser.close();
