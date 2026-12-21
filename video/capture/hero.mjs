// The site's hero, live: node capture/hero.mjs [seconds]
import { freeze, open, record, step } from "./capture.mjs";

const seconds = Number(process.argv[2] ?? 5);
const { browser, page, errors } = await open("/");
await page.clock.install();
await page.reload({ waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
await page.clock.pauseAt(Date.now() + 1000);
await freeze(page);
for (let i = 0; i < 40; i++) await step(page, 50); // let the page's entry transitions finish
const t = Date.now();
const n = await record(page, "public/rec/hero", seconds);
console.log(`${n} frames in ${((Date.now() - t) / 1000).toFixed(0)} s; console errors: ${errors.length ? errors.join(" | ") : "none"}`);
await browser.close();
