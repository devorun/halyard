// Node-only helpers (file system). The browser panel imports index.ts, never this file.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Keypair } from "@stellar/stellar-sdk";
import { fromHex, randomBytes, toHex } from "./bytes.ts";
import { uploadWasmBytes, type Upload } from "./deploy.ts";
import { mldsaKeyFromSeed, type OwnerKey } from "./mldsa.ts";
import type { Chain } from "./tx.ts";

/** Uploads a wasm file. Uploading code that is already on the ledger is allowed and still produces a tx. */
export async function uploadWasm(chain: Chain, payer: Keypair, wasmPath: string): Promise<Upload> {
  return uploadWasmBytes(chain, payer, new Uint8Array(readFileSync(wasmPath)), wasmPath);
}

/**
 * Loads the testnet owner key from `path`, or creates it there (mode 0600).
 * Only the 32-byte keygen seed is stored. Nothing about the secret is logged.
 */
export function loadOrCreateOwnerKey(path: string): { key: OwnerKey; created: boolean } {
  if (existsSync(path)) {
    const { seed } = JSON.parse(readFileSync(path, "utf8")) as { seed: string };
    return { key: mldsaKeyFromSeed(fromHex(seed)), created: false };
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const seed = randomBytes(32);
  writeFileSync(path, JSON.stringify({ alg: "ML-DSA-65", network: "testnet", seed: toHex(seed) }), {
    mode: 0o600,
  });
  chmodSync(path, 0o600);
  return { key: mldsaKeyFromSeed(seed), created: true };
}
