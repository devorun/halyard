// One real run of the panel on the live site, recorded shot by shot: node capture/panel.mjs
//
// A new testnet vault is made in the browser. Each shot is a time-lapse: images are taken as fast as possible
// (3840 × 2160) while the testnet works, and the edit plays them at video speed ("waits shortened" on screen).
// src/panel-run.json gets the tx hashes, the results and the positions of the elements the camera looks at.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { CHROME, SITE } from "./capture.mjs";

const W = 1440, H = 810;
const browser = await chromium.launch({ executablePath: CHROME, args: ["--font-render-hinting=none", "--hide-scrollbars"] });
const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3840 / W, colorScheme: "dark", locale: "en-US", timezoneId: "UTC" });
const page = await context.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(`${SITE}/app`, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
const cdp = await context.newCDPSession(page);

const out = { site: SITE, startedAt: new Date().toISOString(), width: W, height: H, shots: {}, tx: [] };
const root = "public/rec/panel";
await rm(root, { recursive: true, force: true });

const box = async (l) => {
  const b = await l.boundingBox();
  return b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
};
const scrollTo = async (l, top) => {
  await l.evaluate((e, t) => window.scrollTo({ top: e.getBoundingClientRect().top + window.scrollY - t, behavior: "instant" }), top);
  await page.waitForTimeout(300);
};
/** Records from before `act` until `done` resolves, then `tail` more images. */
async function shot(name, { act, done, marks = {}, head = 3, tail = 6 }) {
  const dir = `${root}/${name}`;
  await mkdir(dir, { recursive: true });
  const s = { frames: 0, start: 0, end: 0, before: {}, after: {} };
  const grab = async () => {
    const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 95 });
    await writeFile(`${dir}/${String(s.frames++).padStart(4, "0")}.jpg`, Buffer.from(data, "base64"));
  };
  for (const [k, l] of Object.entries(marks)) if (await l.count()) s.before[k] = await box(l.first());
  for (let i = 0; i < head; i++) await grab();
  s.start = s.frames;
  const t = Date.now();
  if (act) {
    await act();
    let finished = false, failure;
    const wait = done().then(() => (finished = true), (e) => { finished = true; failure = e; });
    while (!finished) await grab();
    await wait;
    if (failure) throw failure;
  }
  s.end = s.frames;
  s.realSeconds = +((Date.now() - t) / 1000).toFixed(1);
  for (let i = 0; i < tail; i++) await grab();
  for (const [k, l] of Object.entries(marks)) if (await l.count()) s.after[k] = await box(l.first());
  out.shots[name] = s;
  console.log(name, s.frames, "images,", s.realSeconds, "s");
}
const T = 120_000;
const card = (h) => page.locator("section.card", { has: page.getByRole("heading", { name: h }) });
const btn = (name) => page.locator("section.card").getByRole("button", { name, exact: true });
const hashOf = async (l) => (await l.getAttribute("title")) ?? "";

try {
  // 1. create the vault
  const create = card("Create a vault");
  await page.locator("text=Testnet ledger").first().waitFor({ timeout: T });
  await scrollTo(create, 150);
  await shot("create", {
    act: () => btn("Create vault").click(),
    done: () => page.getByRole("heading", { name: "Your vault" }).waitFor({ timeout: T }),
    marks: { card: create, button: btn("Create vault") },
    tail: 1,
  });

  // 2. the vault, then the migration
  const vault = card("Your vault"), migrate = card("Migrate XLM into the vault");
  await page.locator(".kv .big", { hasText: "0 XLM" }).first().waitFor({ timeout: T });
  await scrollTo(vault, 84);
  await page.locator(".compare .new").waitFor();
  const amount = page.locator("#migrate-amount");
  await shot("migrate", {
    act: () => btn("Migrate").first().click(),
    done: () => vault.locator(".big", { hasText: "1,000" }).or(vault.locator(".big", { hasText: "1000" })).waitFor({ timeout: T }),
    marks: { vault, owner: vault.locator(".tag"), balance: vault.locator(".big"), migrate, amount, button: page.getByRole("button", { name: "Migrate", exact: true }) },
  });
  out.tx.push({ step: "migrate", ok: true, hash: await hashOf(migrate.locator("p.ok-text a.mono")) });
  await scrollTo(page.locator(".compare"), 330);
  await shot("owner", { marks: { old: page.locator(".compare .old"), new: page.locator(".compare .new") }, head: 2, tail: 0 });

  // 3. demo agent and recipients (not shown), then the agent rule
  await btn("Create demo agent and recipients").click();
  await page.locator("#rule-limit").waitFor({ timeout: T });
  await page.waitForTimeout(1500);
  const rule = card("Give the agent a limited right");
  await scrollTo(rule, 80);
  const sign = rule.locator("button[type=submit]");
  await shot("rule", {
    act: () => sign.click(),
    done: () => page.locator("button", { hasText: "is active" }).waitFor({ timeout: T }),
    marks: { card: rule, limit: page.locator("#rule-limit"), minutes: page.locator("#rule-minutes"), list: page.locator("#rule-list"), button: sign, steps: rule.locator(".steps") },
  });
  out.rule = { limit: await page.locator("#rule-limit").inputValue(), minutes: await page.locator("#rule-minutes").inputValue(), recipients: (await page.locator("#rule-list").inputValue()).split("\n") };
  for (const a of await rule.locator(".steps a.mono").all()) out.tx.push({ step: "rule", ok: true, hash: await hashOf(a) });
  await scrollTo(rule.locator(".steps"), 420);
  await shot("rule-tx", { marks: { button: sign, steps: rule.locator(".steps"), tx: rule.locator(".steps a.mono") }, head: 2, tail: 0 });

  // 4. the agent: one accepted payment, then three attacks
  const run = card("Run the agent");
  const results = run.locator(".result");
  const pay = async (name, button) => {
    const n = await results.count();
    await scrollTo(run, 84);
    await shot(name, {
      act: () => btn(button).click(),
      done: () => results.nth(n).waitFor({ timeout: T }),
      marks: { card: run, button: btn(button), result: results.first() },
    });
    const r = results.first();
    out.tx.push({ step: name, ok: (await r.getAttribute("class")).includes("ok"), hash: await hashOf(r.locator("a.mono")), text: (await r.innerText()).replace(/\s+/g, " ") });
  };
  await pay("pay-a", "Pay A 10 XLM");
  await pay("limit", "Exceed the limit");
  await pay("unknown", "Pay an address not on the list");
  await pay("drain", "Stolen key: drain everything");

  // 5. revoke, then the same payment again
  const revoke = card("Revoke the agent");
  await scrollTo(revoke, 260);
  await shot("revoke", {
    act: () => btn("Revoke agent").click(),
    done: () => revoke.locator("p.ok-text").waitFor({ timeout: T }),
    marks: { card: revoke, button: btn("Revoke agent"), tx: revoke.locator("p.ok-text") },
  });
  out.tx.push({ step: "revoke", ok: true, hash: await hashOf(revoke.locator("p.ok-text a.mono")) });
  await pay("after", "Pay A 10 XLM");
} finally {
  out.finishedAt = new Date().toISOString();
  out.consoleErrors = errors;
  await writeFile("src/panel-run.json", JSON.stringify(out, null, 1) + "\n");
  if (process.exitCode || !out.shots.after) await page.screenshot({ path: "out/panel-stop.png" });
  await browser.close();
}
console.log(out.tx.map((t) => `${t.ok ? "ok " : "NO "} ${t.step} ${t.hash.slice(0, 10)} ${t.text ?? ""}`).join("\n"), "\nconsole errors:", errors.length);
