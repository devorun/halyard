// Writes the computed timeline to out/timeline.json for the other scripts: node scripts/timeline-json.ts
import { writeFileSync } from "node:fs";
import { registerHooks } from "node:module";

registerHooks({
  load(url, ctx, next) {
    return url.endsWith(".json") ? next(url, { ...ctx, importAttributes: { type: "json" } }) : next(url, ctx);
  },
});
const { scenes, segments, total, cues } = await import("../src/timeline.ts");
writeFileSync("out/timeline.json", JSON.stringify({ total, scenes, segments, cues }, null, 1));
console.log("total", total.toFixed(2), "s |", scenes.map((s: { id: string; start: number }) => `${s.id} ${s.start.toFixed(1)}`).join("  "));
