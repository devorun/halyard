// "Try to rob this vault" on the live site, one real run on testnet: node capture/rob.mjs
//
// The visitor's own path: main button, setup, random address, 1000 XLM, "Rob the vault", the refusal. The waits are
// time-lapses (images as fast as possible, played at video speed: "waits shortened" on screen). The press and the
// result are frame-exact: the page's CSS animations are held and stepped by hand, 1/60 s per image.
// src/rob-run.json gets the hashes, the texts on screen and the positions of the elements the camera looks at.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { CHROME, SITE } from "./capture.mjs";

const W = 1440, H = 810, T = 120_000;
const root = "public/rec/rob";
const browser = await chromium.launch({ executablePath: CHROME, args: ["--font-render-hinting=none", "--hide-scrollbars"] });
const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3840 / W, colorScheme: "dark", locale: "en-US", timezoneId: "UTC" });
const page = await context.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(SITE, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(1500);
const cdp = await context.newCDPSession(page);
await rm(root, { recursive: true, force: true });

const out = { site: SITE, startedAt: new Date().toISOString(), width: W, height: H, shots: {}, marks: {}, tx: [] };
const box = async (l) => {
  const b = await l.first().boundingBox();
  return b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
};
const grab = async (name) => {
  const s = (out.shots[name] ??= { frames: 0 });
  if (!s.frames) await mkdir(`${root}/${name}`, { recursive: true });
  const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 95 });
  await writeFile(`${root}/${name}/${String(s.frames++).padStart(4, "0")}.jpg`, Buffer.from(data, "base64"));
};
/** `n` images, 1/60 s apart: every CSS animation and transition is held and set by hand. */
const steps = async (name, n) => {
  for (let i = 0; i < n; i++) {
    await page.evaluate((ms) => {
      for (const a of document.getAnimations()) {
        a.pause();
        if (ms >= Number(a.effect?.getComputedTiming().endTime ?? 0)) a.finish(); else a.currentTime = ms;
      }
    }, (i * 1000) / 60);
    await grab(name);
  }
};
/** Images as fast as possible until `done` resolves. */
const lapse = async (name, done) => {
  const t = Date.now();
  let finished = false, failure;
  const wait = done.then(() => (finished = true), (e) => { finished = true; failure = e; });
  while (!finished) await grab(name);
  await wait;
  out.shots[name].realSeconds = +((Date.now() - t) / 1000).toFixed(1);
  if (failure) throw failure;
};
const rob = page.locator("section.rob");
const title = rob.locator(".rob-title");
const btn = (name) => page.getByRole("button", { name, exact: true });

try {
  // 1. the first screen and its main button
  const start = btn("Try to rob this vault");
  out.marks.start = await box(start);
  out.marks.door = await box(page.locator(".target-door"));
  await start.hover(); // the site turns the wheel a little
  await steps("home", 48);
  if (process.argv[2] === "home") throw new Error("only the first screen was asked for");

  // 2. the setup, until the vault is ready
  await start.click();
  await page.mouse.move(5, 5);
  await lapse("setup", title.filter({ hasText: "You have the agent" }).waitFor({ timeout: T }));
  await page.waitForTimeout(700);
  // 3. the form
  out.marks.card = await box(rob);
  out.marks.title = await box(title);
  out.marks.now = await box(rob.locator(".rob-now"));
  out.readyText = await rob.locator(".rob-head-text").innerText();
  const random = btn("Generate a random address for me"), go = btn("Rob the vault");
  const [to, amount] = [rob.locator("form input").nth(0), rob.locator("form input").nth(1)];
  Object.assign(out.marks, { random: await box(random), to: await box(to), amount: await box(amount), go: await box(go) });
  await grab("ready");
  await random.click();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  if ((await amount.inputValue()) !== "1000") await amount.fill("1000");
  out.to = await to.inputValue();
  out.amount = await amount.inputValue();
  Object.assign(out.marks, { go2: await box(go), to2: await box(to), amount2: await box(amount) });
  await grab("filled");
  for (const a of await rob.locator(".rob-stages a").all()) out.tx.push({ step: (await a.getAttribute("aria-label")).replace("Transaction of the step: ", ""), ok: true, hash: (await a.getAttribute("href")).split("/").pop() });

  // 4. the attempt. The moment the result is on the page its animations are held at their first frame.
  await page.evaluate(() => {
    const hold = () => {
      if (!document.querySelector(".rob-title.is-blocked, .rob-title.is-paid, .rob-title.is-other, .rob-title.is-unknown")) return;
      watch.disconnect();
      for (const a of document.getAnimations()) { a.pause(); a.currentTime = 0; }
      window.__held = true;
    };
    const watch = new MutationObserver(hold);
    watch.observe(document.querySelector("section.rob"), { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await go.click();
  await page.mouse.move(5, 5);
  await lapse("attack", page.waitForFunction(() => window.__held === true, null, { timeout: T }));
  // 5. the result, 1/60 s per image
  await steps("result", 60);
  const link = rob.locator("a.rob-tx"), dd = rob.locator(".rob-balance dd");
  Object.assign(out.marks, { refused: await box(title), sentence: await box(rob.locator(".rob-now")), balance: await box(rob.locator(".rob-balance")), before: await box(dd.nth(0)), after: await box(dd.nth(1)), link: await box(link), resultCard: await box(rob) });
  out.result = { title: await title.innerText(), text: (await rob.locator(".rob-head-text").innerText()).replace(/\s+/g, " "), detail: (await rob.locator(".rob-result").innerText()).replace(/\s+/g, " "), before: await dd.nth(0).innerText(), after: await dd.nth(1).innerText() };
  out.tx.push({ step: "rob", ok: false, hash: (await link.getAttribute("href")).split("/").pop() });
} finally {
  out.finishedAt = new Date().toISOString();
  out.consoleErrors = errors;
  await writeFile("src/rob-run.json", JSON.stringify(out, null, 1) + "\n");
  if (!out.result) await page.screenshot({ path: "out/rob-stop.png" });
  await browser.close();
}
console.log(JSON.stringify(out, null, 1));
