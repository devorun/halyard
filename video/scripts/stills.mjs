// Checks the edit without a full render: NODE_OPTIONS=--require=... node scripts/stills.mjs <out dir> <n> [scene ids…]
// Writes n evenly spaced frames of every scene (or of the given ones) and prints the length. "s0@10.6" = one frame,
// 10.6 s into scene s0.
import { mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { bundle } from "@remotion/bundler";
import { openBrowser, renderStill, selectComposition } from "@remotion/renderer";
import { readFileSync } from "node:fs";

const [out, count, ...only] = process.argv.slice(2);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const browserExecutable = process.env.REMOTION_CHROME ?? null;
const serveUrl = await bundle({ entryPoint: resolve("src/index.ts"), publicDir: resolve("public"), symlinkPublicDir: true });
const browser = await openBrowser("chrome", { browserExecutable });
const composition = await selectComposition({ serveUrl, id: "Demo", puppeteerInstance: browser, browserExecutable });
const { scenes } = JSON.parse(readFileSync("out/timeline.json", "utf8"));
const jobs = [];
for (const s of scenes) {
  for (const o of only.filter((x) => x.startsWith(`${s.id}@`))) jobs.push({ name: o.replace(/@(\d+)\.?/, (_, n) => `-${n.padStart(2, "0")}.`), t: s.start + Number(o.split("@")[1]) });
  if (only.length && !only.includes(s.id)) continue;
  for (let i = 0; i < Number(count); i++) jobs.push({ name: `${s.id}-${String(i).padStart(2, "0")}`, t: s.start + 0.7 + ((s.length - 1.4) * i) / (Number(count) - 1) });
}
const work = async () => {
  for (let j; (j = jobs.shift()); ) await renderStill({ composition, serveUrl, frame: Math.round(j.t * composition.fps), output: join(out, `${j.name}.jpg`), imageFormat: "jpeg", jpegQuality: 88, scale: 0.5, puppeteerInstance: browser, browserExecutable });
};
await Promise.all([work(), work(), work(), work()]);
await browser.close({ silent: true });
console.log("length", (composition.durationInFrames / composition.fps).toFixed(1), "s");
