// ML-DSA-65 owner key, in the Starseal / Perch / nido wire format.
//
// - key_data = sha256(public_key)
// - sig_data = xdr(ScMap{ public_key: Bytes, signature: Bytes })
// - signature = pure ML-DSA.Sign over the 32-byte auth digest, context "nido-mldsa-v1"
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

export function encodeSigData(publicKey: Uint8Array, signature: Uint8Array): Uint8Array {
  if (publicKey.length !== PUBLIC_KEY_LEN) throw new TypeError("not an ML-DSA-65 public key");
  if (signature.length !== SIGNATURE_LEN) throw new TypeError("not an ML-DSA-65 signature");
  return new Uint8Array(
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("public_key"), val: xdr.ScVal.scvBytes(publicKey) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signature"), val: xdr.ScVal.scvBytes(signature) }),
    ]).toXDR(),
  );
}
