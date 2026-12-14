// ML-DSA-65 owner key, in the Starseal / Perch / nido wire format.
//
// - key_data = sha256(public_key)
// - sig_data = xdr(ScMap{ public_key: Bytes, signature: Bytes })
// - signature = pure ML-DSA.Sign over the 32-byte auth digest, context "nido-mldsa-v1"
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { xdr } from "@stellar/stellar-sdk";

export const CONTEXT = new TextEncoder().encode("nido-mldsa-v1");
export const PUBLIC_KEY_LEN = 1952;
export const SIGNATURE_LEN = 3309;

export interface OwnerKey {
  readonly publicKey: Uint8Array;
  readonly keyData: Uint8Array;
  sign(digest: Uint8Array): Uint8Array;
}

/** Rebuilds an ML-DSA-65 owner key from its 32-byte keygen seed. */
export function mldsaKeyFromSeed(seed: Uint8Array): OwnerKey {
  const { publicKey, secretKey } = ml_dsa65.keygen(seed);
  return {
    publicKey,
    keyData: sha256(publicKey),
    sign: (digest) => ml_dsa65.sign(digest, secretKey, { context: CONTEXT }),
  };
}

/**
 * Loads the testnet owner key from `path`, or creates it there (mode 0600).
 * Only the 32-byte keygen seed is stored. Nothing about the secret is logged.
 */
export function loadOrCreateOwnerKey(path: string): { key: OwnerKey; created: boolean } {
  if (existsSync(path)) {
    const { seed } = JSON.parse(readFileSync(path, "utf8")) as { seed: string };
    return { key: mldsaKeyFromSeed(Uint8Array.from(Buffer.from(seed, "hex"))), created: false };
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const seed = randomBytes(32);
  writeFileSync(path, JSON.stringify({ alg: "ML-DSA-65", network: "testnet", seed: seed.toString("hex") }), {
    mode: 0o600,
  });
  chmodSync(path, 0o600);
  return { key: mldsaKeyFromSeed(seed), created: true };
}

export function encodeSigData(publicKey: Uint8Array, signature: Uint8Array): Uint8Array {
  if (publicKey.length !== PUBLIC_KEY_LEN) throw new TypeError("not an ML-DSA-65 public key");
  if (signature.length !== SIGNATURE_LEN) throw new TypeError("not an ML-DSA-65 signature");
  return new Uint8Array(
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("public_key"), val: xdr.ScVal.scvBytes(Buffer.from(publicKey)) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signature"), val: xdr.ScVal.scvBytes(Buffer.from(signature)) }),
    ]).toXDR(),
  );
}
