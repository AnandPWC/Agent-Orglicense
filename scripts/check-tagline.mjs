/*
 * Opens the assistant as a guest and reports whether the Agentforce tagline
 * still renders under the composer.
 *
 * Opens a real messaging conversation, so run it sparingly.
 *
 * Usage:
 *   node scripts/check-tagline.mjs
 */
import { chromium } from "../force-app/main/default/uiBundles/externalReact/node_modules/playwright/index.mjs";

const SITE_URL =
  "https://orgfarm-a1b711943a-dev-ed.develop.my.site.com/externalreact/";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

await page.goto(SITE_URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
await page.getByRole("button", { name: /^Open Agentforce$/ }).click();
await page.getByRole("button", { name: "Expand assistant" }).click();
await page.getByRole("button", { name: /type your own question/i }).click();
await page.waitForTimeout(25_000);

const taglines = [];
for (const frame of page.frames()) {
  const found = await frame
    .getByText(/powered by agentforce/i)
    .count()
    .catch(() => 0);
  if (found) taglines.push(`${found} in ${frame.url().slice(0, 90)}`);
}

console.log(
  taglines.length
    ? `TAGLINE STILL PRESENT:\n  ${taglines.join("\n  ")}`
    : "TAGLINE GONE"
);

await page.screenshot({ path: "scripts/.screens/assistant-tagline.png" });
await browser.close();
