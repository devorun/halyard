// Vite config for the Halyard site. `vite preview` serves the same security headers as vercel.json, so
// the CSP can be checked locally before a Vercel preview deploy.
import { readdirSync, readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { demoRun, maxPaymentRun, mcpInjectionRun, mcpRun, mcpSummary, usdcRun, panelRun, showcaseRun, showcaseSummary, summary } from "./src/lib/proof-runs.ts";

interface VercelJson {
  headers: { source: string; headers: { key: string; value: string }[] }[];
}

const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as VercelJson;
const securityHeaders = Object.fromEntries(vercel.headers[0].headers.map((h) => [h.key, h.value]));

const proofDir = new URL("../docs/proof/", import.meta.url);
const readProof = (name: string) => JSON.parse(readFileSync(new URL(name, proofDir), "utf8"));
const newest = (prefix: string) =>
  readdirSync(proofDir)
    .filter((f) => f.startsWith(prefix) && /^\d.*\.json$/.test(f.slice(prefix.length)))
    .sort()
    .at(-1);

/**
 * Build-time proof data from docs/proof/: `virtual:proof-summary` (landing page: summary, the hero feed
 * and the showcase vault's setup record, a few kB) and `virtual:proof-runs` (the /proof page: every row of the
 * reference, regression, panel e2e, showcase, max-payment, USDC, MCP and prompt-injection records). The pages never import the raw records or the Stellar SDK.
 */
function proofData(): Plugin {
  const ids = { summary: "virtual:proof-summary", runs: "virtual:proof-runs" };
  return {
    name: "halyard-proof-data",
    resolveId(id) {
      return id === ids.summary || id === ids.runs ? `\0${id}` : null;
    },
    load(id) {
      if (id === `\0${ids.summary}`) {
        this.addWatchFile(new URL("latest.json", proofDir).pathname);
        const sc = newest("showcase-");
        const show = sc ? showcaseSummary(readProof(sc), sc) : null;
        const mcp = newest("mcp-");
        return `export default ${JSON.stringify(summary(readProof("latest.json"), "latest.json", show, mcp ? mcpSummary(readProof(mcp), mcp) : null))};`;
      }
      if (id === `\0${ids.runs}`) {
        const runs = [demoRun(readProof("latest.json"), "reference", "latest.json")];
        const reg = newest("regression-");
        if (reg) runs.push(demoRun(readProof(reg), "regression", reg));
        const panel = newest("panel-e2e-");
        if (panel) runs.push(panelRun(readProof(panel), panel));
        const sc = newest("showcase-");
        if (sc) runs.push(showcaseRun(readProof(sc), sc));
        // The record config/testnet.json names: the newest one may be a visitor's own run of `npm run demo:max-payment`.
        const named = JSON.parse(readFileSync(new URL("../config/testnet.json", import.meta.url), "utf8")).maxPayment?.proof as string | undefined;
        const cap = named?.replace("docs/proof/", "");
        if (cap) runs.push(maxPaymentRun(readProof(cap), cap));
        const usdc = newest("usdc-");
        if (usdc) runs.push(usdcRun(readProof(usdc), usdc));
        const mcp = newest("mcp-");
        if (mcp) runs.push(mcpRun(readProof(mcp), mcp));
        const inj = newest("mcp-injection-");
        if (inj) runs.push(mcpInjectionRun(readProof(inj), inj));
        return `export default ${JSON.stringify(runs)};`;
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [react(), proofData()],
  // .env / .env.example live at the repository root.
  envDir: "..",
  build: {
    target: "es2022",
    sourcemap: false,
    // Never inline assets as data: URIs (the CSP allows fonts and scripts from self only).
    assetsInlineLimit: 0,
    // The /app chunk carries the Stellar SDK and ML-DSA; it is loaded only on /app.
    chunkSizeWarningLimit: 1500,
  },
  preview: { headers: securityHeaders },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // The wallet kit imports names from a CommonJS package; let Vite resolve them, as in the build.
    server: { deps: { inline: [/@creit\.tech\/stellar-wallets-kit/] } },
  },
});
