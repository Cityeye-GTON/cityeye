#!/usr/bin/env node
/**
 * npm run demo:screens — fallback screenshots of the public screens of the
 * show (home, map, feed, report form, about) at 1440 and 390 px, saved to
 * docs/presentation/fallback/. A status page needs a real ticket (none exists
 * for demo data), cabinets need a sign-in: both are taken by hand.
 *
 * Uses playwright-core with the Chrome installed on the machine (no browser
 * download). Run: node scripts/demo/screens.mjs
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const SITE = (process.env.PUBLIC_URL ?? 'https://cityeye.cityeye-mvp.workers.dev').replace(
  /\/$/,
  '',
);
const OUT = 'docs/presentation/fallback';
const PAGES = [
  ['home', '/'],
  ['map', '/map'],
  ['feed', '/feed'],
  ['report', '/report'],
  ['about', '/about'],
];
const SIZES = [
  ['1440', { width: 1440, height: 900 }],
  ['390', { width: 390, height: 844 }],
];

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
let failed = 0;
try {
  for (const [sizeName, viewport] of SIZES) {
    const context = await browser.newContext({ viewport });
    for (const [name, path] of PAGES) {
      const page = await context.newPage();
      const file = `${OUT}/${name}-${sizeName}.png`;
      try {
        const response = await page.goto(`${SITE}${path}`, {
          waitUntil: 'networkidle',
          timeout: 30_000,
        });
        if (!response || response.status() !== 200) throw new Error(`HTTP ${response?.status()}`);
        await page.waitForTimeout(1500);
        await page.screenshot({ path: file, fullPage: false });
        console.log(`ok    ${file}`);
      } catch (error) {
        failed += 1;
        console.log(`FAIL  ${file}: ${error.message}`);
      }
      await page.close();
    }
    await context.close();
  }
} finally {
  await browser.close();
}
console.log('Не снято автоматически: страница статуса обращения и кабинеты (снять вручную).');
process.exit(failed === 0 ? 0 : 1);
