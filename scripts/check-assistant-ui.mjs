/*
 * Walks the redesigned assistant as an unauthenticated visitor and screenshots
 * each state: launcher, welcome view, expanded, and a real answer.
 *
 * The final step opens a real messaging conversation, so run it sparingly.
 *
 * Usage:
 *   node scripts/check-assistant-ui.mjs
 */
import { chromium } from '../force-app/main/default/uiBundles/externalReact/node_modules/playwright/index.mjs';

const SITE_URL =
  'https://orgfarm-a1b711943a-dev-ed.develop.my.site.com/externalreact/';
const shot = (name) => `scripts/.screens/assistant-${name}.png`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

await page.goto(SITE_URL, { waitUntil: 'domcontentloaded', timeout: 90_000 });

const launcher = page.getByRole('button', { name: /^Open Agentforce$/ });
await launcher.waitFor({ timeout: 45_000 });
await page.screenshot({ path: shot('1-launcher') });
console.log('launcher visible');

await launcher.click();
const panel = page.getByRole('dialog', { name: 'Agentforce' });
await panel.waitFor({ timeout: 20_000 });
await page.getByRole('heading', { name: /How can Agentforce help/ }).waitFor({
  timeout: 45_000,
});
await page.waitForTimeout(1_500);
await page.screenshot({ path: shot('2-welcome-docked') });
console.log('welcome view rendered');

await page.getByRole('button', { name: 'Expand assistant' }).click();
await page.waitForTimeout(1_200);
await page.screenshot({ path: shot('3-welcome-fullscreen') });
console.log('expanded');

const prompts = await page
  .locator('[role="dialog"] ul button')
  .allTextContents();
console.log('prompts:', prompts);

await page.locator('[role="dialog"] ul button').first().click();
console.log('prompt sent, waiting for the agent...');
await page.waitForTimeout(50_000);
await page.screenshot({ path: shot('4-answer') });

console.log('\nconsole errors:', errors.length);
errors.slice(0, 10).forEach((t) => console.log(' -', t.slice(0, 200)));

await browser.close();
