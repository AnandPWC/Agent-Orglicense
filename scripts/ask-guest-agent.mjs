/*
 * End-to-end check: asks the live agent a licensing question as a guest and
 * prints its reply, which exercises the Apex action behind it.
 *
 * The org caps total messaging conversations, so run this sparingly.
 *
 * Usage:
 *   node scripts/ask-guest-agent.mjs "how many licenses are left?"
 */
import { chromium } from '../force-app/main/default/uiBundles/externalReact/node_modules/playwright/index.mjs';

const SITE_URL =
  'https://orgfarm-a1b711943a-dev-ed.develop.my.site.com/externalreact/';
const question = process.argv[2] ?? 'How many Salesforce licenses are left?';

const browser = await chromium.launch();
const page = await browser.newPage();

await page.goto(SITE_URL, { waitUntil: 'domcontentloaded', timeout: 90_000 });
await page.waitForTimeout(18_000);

/** The client nests frames, so find whichever one actually holds the input. */
let chat;
let input;
for (const frame of page.frames()) {
  const candidate = frame.getByPlaceholder(/type your message/i).first();
  if (await candidate.count()) {
    chat = frame;
    input = candidate;
    break;
  }
}

if (!input) {
  console.log('Message input not found. Frames:');
  page.frames().forEach((frame) => console.log(' -', frame.url().slice(0, 140)));
  await browser.close();
  process.exit(1);
}

await input.waitFor({ timeout: 30_000 });
await input.fill(question);
await input.press('Enter');

// The agent runs an Apex action before answering, so allow for a slow turn.
await page.waitForTimeout(45_000);

const transcript = await chat.evaluate(() =>
  [...document.querySelectorAll('[class*="message"], [part*="message"]')]
    .map((node) => node.textContent?.trim())
    .filter((text) => text && text.length > 2)
);

console.log('QUESTION:', question);
console.log('\nTRANSCRIPT');
[...new Set(transcript)].slice(-12).forEach((line) => console.log(' •', line.slice(0, 500)));

await page.screenshot({ path: 'scripts/guest-agent-answer.png', fullPage: true });
await browser.close();
