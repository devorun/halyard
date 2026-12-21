// Frame-exact capture of the live site: 1920 × 1080 CSS px at 2× (3840 × 2160 images), 60 fps, no visible cursor.
//
// The page's clock (Date, timers, requestAnimationFrame) is Playwright's fake clock, and every CSS animation and
// transition is paused and stepped by hand. Each frame therefore shows exactly 1/60 s more than the last one, however
// long the screenshot takes: no dropped frames, and text stays sharp in a 2× zoom. Network calls are real.
import { mkdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

export const FPS = 60;
export const SITE = "https://halyard-stellar.vercel.app";
export const CHROME = process.env.CHROME ?? join(homedir(), ".cache/ms-playwright/chromium-1140/chrome-linux/chrome");

export async function open(path = "/") {
  const browser = await chromium.launch({ executablePath: CHROME, args: ["--font-render-hinting=none", "--hide-scrollbars"] });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
    reducedMotion: "no-preference",
    locale: "en-US",
    timezoneId: "UTC",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(SITE + path, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  return { browser, page, errors };
}

/** Freezes the page so that only `step` moves its time. */
export async function freeze(page) {
  await page.evaluate(() => {
    window.__step = (ms) => {
      for (const a of document.getAnimations()) {
        if (a.playState === "running") a.pause();
        if (a.playState !== "paused") continue;
        const end = a.effect?.getComputedTiming().endTime ?? Infinity;
        const next = Number(a.currentTime ?? 0) + ms;
        if (next >= end) a.finish();
        else a.currentTime = next;
      }
    };
  });
}

export async function step(page, ms = 1000 / FPS) {
  await page.clock.runFor(ms);
  await page.evaluate((d) => window.__step(d), ms);
}

/** Records `seconds` into dir/00000.jpg …; `onFrame(i)` can act on the page before a frame is taken. */
export async function record(page, dir, seconds, onFrame) {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const n = Math.round(seconds * FPS);
  // One raw CDP call per frame: faster than page.screenshot, which waits for fonts and layout every time.
  const cdp = await page.context().newCDPSession(page);
  const { writeFile } = await import("node:fs/promises");
  for (let i = 0; i < n; i++) {
    await onFrame?.(i);
    const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 96 });
    await writeFile(join(dir, `${String(i).padStart(5, "0")}.jpg`), Buffer.from(data, "base64"));
    await step(page);
  }
  return n;
}
