import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { MAX_PAYMENT, panelConfig, REFERENCE } from "./config.ts";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), "utf8"));

describe("public config", () => {
  test("no environment variables: values come from config/testnet.json", () => {
    const c = panelConfig({} as ImportMetaEnv);
    const file = read("config/testnet.json");
    expect(c.network.rpcUrl).toBe(file.network.rpcUrl);
    expect(c.network.horizonUrl).toBe(file.network.horizonUrl);
    expect(c.network.friendbotUrl).toBe(file.network.friendbotUrl);
    expect(c.network.passphrase).toBe(file.network.passphrase);
    expect(c.mldsaVerifier).toBe(file.reference.mldsaVerifier);
    expect(c.accountWasmHash).toBe(file.reference.accountWasmHash);
    expect(c.maxPaymentPolicy).toBe(file.maxPayment?.policy ?? null);
  });

  test("config/testnet.json maxPayment names a record of the policy that the newest docs/proof/max-payment-<date>.json uses", () => {
    const dir = new URL("docs/proof/", root);
    const newest = readdirSync(dir).filter((f) => /^max-payment-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1);
    if (!newest) {
      expect(MAX_PAYMENT).toBeNull();
      return;
    }
    // The newest one may be a visitor's own run of `npm run demo:max-payment`, on the same policy.
    for (const file of [`docs/proof/${newest}`, read("config/testnet.json").maxPayment.proof as string]) {
      const run = read(file);
      expect(MAX_PAYMENT).toMatchObject({ policy: run.maxPaymentPolicy.contract, wasmHash: run.maxPaymentPolicy.wasmHash });
    }
  });

  test("empty VITE_ values fall back, non-empty ones override", () => {
    const other = "CA".padEnd(56, "A");
    const c = panelConfig({ VITE_MLDSA_VERIFIER: "", VITE_ALLOWLIST_POLICY: other } as ImportMetaEnv);
    expect(c.mldsaVerifier).toBe(REFERENCE.mldsaVerifier);
    expect(c.allowlistPolicy).toBe(other);
  });

  test("config/testnet.json matches the reference run in docs/proof/latest.json", () => {
    const proof = read("docs/proof/latest.json");
    expect(REFERENCE.runId).toBe(proof.runId);
    expect(REFERENCE.mldsaVerifier).toBe(proof.contracts.mldsaVerifier);
    expect(REFERENCE.ed25519Verifier).toBe(proof.contracts.ed25519Verifier);
    expect(REFERENCE.spendingLimitPolicy).toBe(proof.contracts.spendingLimitPolicy);
    expect(REFERENCE.allowlistPolicy).toBe(proof.contracts.allowlistPolicy);
    expect(REFERENCE.accountWasmHash).toBe(proof.wasm.account.hash);
  });

  test("vercel.json connect-src lists the RPC, Horizon and Friendbot origins", () => {
    const vercel = read("vercel.json");
    const csp: string = vercel.headers[0].headers.find((h: { key: string }) => h.key === "Content-Security-Policy").value;
    const connect = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("connect-src"))!.split(/\s+/);
    const c = panelConfig({} as ImportMetaEnv);
    for (const url of [c.network.rpcUrl, c.network.horizonUrl, c.network.friendbotUrl]) {
      expect(connect).toContain(new URL(url).origin);
    }
  });

  test("vercel.json frame-src allows only the youtube-nocookie player", () => {
    const vercel = read("vercel.json");
    const csp: string = vercel.headers[0].headers.find((h: { key: string }) => h.key === "Content-Security-Policy").value;
    const frame = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("frame-src"))!;
    expect(frame).toBe("frame-src https://www.youtube-nocookie.com");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
