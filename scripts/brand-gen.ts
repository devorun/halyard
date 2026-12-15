// Generates every brand asset from the one symbol file, app/src/brand/symbol.ts:
//   app/public/favicon.svg                 favicon (dark tile, widened gaps so it reads at 16 and 32 px)
//   assets/brand/halyard-symbol-{teal,white,black}.svg   the mark in the three brand colours, transparent
//   assets/brand/render/og.html            source of the Open Graph image (1200 × 630)
//   assets/brand/render/apple-touch-icon.html            source of the apple-touch icon (180 × 180)
// The two PNGs (app/public/og.png, app/public/apple-touch-icon.png) are screenshots of the HTML files
// in any headless Chromium, run from the repository root, for example:
//   chrome --headless=new --hide-scrollbars --window-size=1200,630 --screenshot=app/public/og.png assets/brand/render/og.html
//   chrome --headless=new --hide-scrollbars --window-size=180,180 --screenshot=app/public/apple-touch-icon.png assets/brand/render/apple-touch-icon.html
// Run: npm run brand:gen
import { mkdirSync, writeFileSync } from "node:fs";
import { BRAND_COLORS, SYMBOL_PATHS, SYMBOL_VIEWBOX, symbolSvg } from "../app/src/brand/symbol.ts";

const root = new URL("../", import.meta.url);
const write = (path: string, text: string) => {
  const url = new URL(path, root);
  mkdirSync(new URL(".", url), { recursive: true });
  writeFileSync(url, text);
  console.log(`wrote ${path}`);
};

// Favicon: dark tile, teal mark, gaps widened for small sizes.
write("app/public/favicon.svg", symbolSvg(BRAND_COLORS.teal, { size: 32, tile: BRAND_COLORS.black, tileRadius: 14, small: true, inset: 1 }));

for (const [name, fill] of Object.entries(BRAND_COLORS)) {
  write(`assets/brand/halyard-symbol-${name}.svg`, symbolSvg(fill, { size: 64 }));
}

const paths = SYMBOL_PATHS.map((d) => `<path d="${d}"/>`).join("");
const font = "../../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2";
const mono = "../../../node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2";

const og = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Halyard OG image</title>
<style>
@font-face { font-family: "Inter Variable"; src: url(${font}) format("woff2"); font-weight: 100 900; }
@font-face { font-family: "JetBrains Mono"; src: url(${mono}) format("woff2"); }
html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: ${BRAND_COLORS.black}; }
body { position: relative; font-family: "Inter Variable", sans-serif; color: #F5F7F8; -webkit-font-smoothing: antialiased; }
.grid { position: absolute; inset: 0;
  background-image: linear-gradient(rgba(255,255,255,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.05) 1px, transparent 1px);
  background-size: 56px 56px; -webkit-mask-image: radial-gradient(ellipse 75% 85% at 78% 35%, #000 0%, transparent 72%); }
.glow { position: absolute; inset: 0; background: radial-gradient(ellipse 45% 55% at 82% 30%, rgba(45,212,191,0.14), transparent 70%); }
.mark { position: absolute; right: 70px; top: 118px; width: 360px; height: 360px; color: ${BRAND_COLORS.teal}; }
.content { position: absolute; left: 80px; top: 72px; right: 80px; bottom: 64px; display: flex; flex-direction: column; }
.brand { display: flex; align-items: center; gap: 14px; font-size: 34px; font-weight: 600; letter-spacing: -0.02em; }
.brand svg { width: 44px; height: 44px; color: ${BRAND_COLORS.teal}; }
h1 { margin: 64px 0 0; font-size: 72px; line-height: 1.04; font-weight: 600; letter-spacing: -0.035em; max-width: 680px; }
h1 span { color: ${BRAND_COLORS.teal}; }
p { margin: 28px 0 0; font-size: 25px; line-height: 1.4; color: #8A9099; max-width: 640px; }
.foot { margin-top: auto; display: flex; align-items: center; gap: 18px; font-family: "JetBrains Mono", monospace; font-size: 18px; color: #8A9099; }
.badge { display: inline-flex; align-items: center; gap: 10px; height: 36px; padding: 0 16px; border-radius: 999px; border: 1px solid rgba(45,212,191,0.4); background: rgba(45,212,191,0.1); color: ${BRAND_COLORS.teal}; letter-spacing: 0.12em; text-transform: uppercase; font-size: 15px; }
.badge::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: ${BRAND_COLORS.teal}; }
</style></head>
<body>
<div class="grid"></div><div class="glow"></div>
<svg class="mark" viewBox="${SYMBOL_VIEWBOX}" fill="currentColor" aria-hidden="true">${paths}</svg>
<div class="content">
  <div class="brand"><svg viewBox="${SYMBOL_VIEWBOX}" fill="currentColor" aria-hidden="true">${paths}</svg>Halyard</div>
  <h1>Give your AI agent<br>a <span>budget</span>,<br>not your keys.</h1>
  <p>A post-quantum (ML-DSA-65) vault on Stellar with limited, revocable agent rights.</p>
  <div class="foot"><span class="badge">Testnet</span><span>Not audited · Not for real funds</span></div>
</div>
</body></html>
`;
write("assets/brand/render/og.html", og);

const touch = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Halyard apple-touch icon</title>
<style>
html, body { margin: 0; width: 180px; height: 180px; overflow: hidden; background: ${BRAND_COLORS.black}; }
svg { position: absolute; left: 22px; top: 22px; width: 136px; height: 136px; color: ${BRAND_COLORS.teal}; }
</style></head>
<body><svg viewBox="${SYMBOL_VIEWBOX}" fill="currentColor" aria-hidden="true">${paths}</svg></body></html>
`;
write("assets/brand/render/apple-touch-icon.html", touch);
