// The /proof page and the stellar.expert page of one of its hashes, as tall stills: node capture/proof.mjs
import { mkdir, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { CHROME, SITE } from "./capture.mjs";

const run = JSON.parse(readFileSync("../docs/proof/latest.json", "utf8"));
const step = run.steps.find((s) => s.n === 19); // "Agent pays A 10 XLM more (over the 50 XLM limit)", rejected
const W = 1440, H = 3300;
const browser = await chromium.launch({ executablePath: CHROME, args: ["--font-render-hinting=none", "--hide-scrollbars"] });
const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3840 / W, colorScheme: "dark", locale: "en-US", timezoneId: "UTC" });
await mkdir("public/rec/proof", { recursive: true });
const box = async (l) => { const b = await l.boundingBox(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
const out = { width: W, height: H, step: { n: step.n, hash: step.txHash, link: step.link } };

const page = await context.newPage();
await page.goto(`${SITE}/proof`, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(800);
const row = page.locator("tr", { has: page.locator(`a[href*="${step.txHash}"]`) });
out.result = await box(page.locator(".run-facts > div").nth(3));
out.table = await box(page.locator(".proof-table"));
out.row = await box(row);
out.hash = await box(row.locator(`a[href*="${step.txHash}"]`));
out.resultText = await page.locator(".run-facts > div").nth(3).innerText();
await page.screenshot({ path: "public/rec/proof/proof.jpg", type: "jpeg", quality: 95 });

const ex = await context.newPage();
await ex.setViewportSize({ width: W, height: 1100 });
await ex.goto(step.link, { waitUntil: "domcontentloaded" });
await ex.getByText(step.txHash.slice(0, 8)).first().waitFor({ timeout: 40000 }).catch(() => console.log("hash text not found"));
await ex.waitForTimeout(5000);
await ex.screenshot({ path: "public/rec/proof/expert.jpg", type: "jpeg", quality: 95 });
out.expertText = (await ex.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 900);
await writeFile("src/proof-page.json", JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(out));
await browser.close();
