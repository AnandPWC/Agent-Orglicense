/*
 * Checks, as an unauthenticated visitor, that the licence suggestion opens the
 * licence page instead of messaging the agent, and that the page renders real
 * seat counts on both a client-side navigation and a cold load.
 *
 * Usage:
 *   node scripts/check-license-page.mjs
 */
import { chromium } from "../force-app/main/default/uiBundles/externalReact/node_modules/playwright/index.mjs";

const SITE_URL =
  "https://orgfarm-a1b711943a-dev-ed.develop.my.site.com/externalreact/";
const shot = (name) => `scripts/.screens/licenses-${name}.png`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

await page.goto(SITE_URL, { waitUntil: "domcontentloaded", timeout: 90_000 });

const launcher = page.getByRole("button", { name: /^Open Agentforce$/ });
await launcher.waitFor({ timeout: 45_000 });
await launcher.click();

await page.getByRole("heading", { name: /How can Agentforce help/ }).waitFor({
  timeout: 45_000
});
console.log("welcome view rendered");

const chip = page.getByRole("button", { name: /How many licenses do we have/ });
await chip.click();
console.log("suggestion clicked");

await page.waitForURL(/\/licenses$/, { timeout: 15_000 });
console.log("navigated to", new URL(page.url()).pathname);

await page.getByRole("heading", { name: "Org licenses" }).waitFor({
  timeout: 20_000
});
await page.locator("table tbody tr").first().waitFor({ timeout: 30_000 });

const rows = await page
  .locator("table tbody tr")
  .evaluateAll((trs) =>
    trs.map((tr) =>
      [...tr.querySelectorAll("td")]
        .map((td) => td.textContent.trim())
        .join(" | ")
    )
  );
console.log(`\n${rows.length} licence rows:`);
rows.forEach((r) => console.log("  ", r));

const launcherBack = await launcher.isVisible();
console.log("\nassistant minimised after navigating:", launcherBack);

await page.screenshot({ path: shot("1-after-navigation"), fullPage: true });

// A cold load proves the page stands on its own, not just as a chat follow-on.
await page.goto(`${SITE_URL}licenses`, {
  waitUntil: "domcontentloaded",
  timeout: 90_000
});
await page.locator("table tbody tr").first().waitFor({ timeout: 45_000 });
const coldRows = await page.locator("table tbody tr").count();
console.log("rows on a cold load:", coldRows);
await page.screenshot({ path: shot("2-direct-load"), fullPage: true });

console.log("\nconsole errors:", errors.length);
errors.slice(0, 10).forEach((t) => console.log(" -", t.slice(0, 200)));

await browser.close();
