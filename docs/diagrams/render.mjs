/*
 * Renders the SVG diagrams in this folder to 2x PNGs.
 * The SVG is the source of truth; the PNG is generated output for embedding.
 *
 * Usage:
 *   node docs/diagrams/render.mjs
 */
import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '../../force-app/main/default/uiBundles/externalReact/node_modules/playwright/index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const svgFiles = (await readdir(here)).filter((name) => name.endsWith('.svg'));

const browser = await chromium.launch();

for (const svgFile of svgFiles) {
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(join(here, svgFile)).href);

  const { width, height } = await page.evaluate(() => {
    const svg = document.querySelector('svg');
    return {
      width: Number(svg.getAttribute('width')),
      height: Number(svg.getAttribute('height')),
    };
  });

  await page.setViewportSize({ width, height });
  const pngFile = svgFile.replace(/\.svg$/, '.png');
  await page.screenshot({ path: join(here, pngFile) });
  await page.close();

  console.log(`${svgFile} → ${pngFile} (${width}×${height} @2x)`);
}

await browser.close();
