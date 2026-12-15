// Vite config for the Halyard panel. `vite preview` serves the same security headers as
// vercel.json, so the CSP can be checked locally before a Vercel preview deploy.
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

interface VercelJson {
  headers: { source: string; headers: { key: string; value: string }[] }[];
}

const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as VercelJson;
const securityHeaders = Object.fromEntries(vercel.headers[0].headers.map((h) => [h.key, h.value]));

export default defineConfig({
  plugins: [react()],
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
  },
});
