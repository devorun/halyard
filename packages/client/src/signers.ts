// The two kinds of keys that sign for a Halyard account. Both are OpenZeppelin
// `Signer::External(verifier, key_data)` signers and sign the 0.8.0 auth digest.
//
// - Owner: ML-DSA-65 (see mldsa.ts), key_data = sha256(public key), sig_data = Starseal wire format.
// - Agent: Ed25519, key_data = the 32-byte public key, sig_data = the 64-byte signature.
import { Keypair } from "@stellar/stellar-sdk";
import { encodeSigData, type OwnerKey } from "./mldsa.ts";

/** A key that can sign the 32-byte OZ auth digest for an External signer. */
export interface DigestSigner {
  /** `key_data` of `Signer::External(verifier, key_data)`. */
  readonly keyData: Uint8Array;
  /** Returns `sig_data` for the digest. */
  sign(digest: Uint8Array): Uint8Array;
}

export function ownerSigner(owner: OwnerKey): DigestSigner {
  return {
    keyData: owner.keyData,
    sign: (digest) => encodeSigData(owner.publicKey, owner.sign(digest)),
  };
}

/** Ed25519 agent key. Not a Stellar account; a separate G account pays its fees. */
export function agentSigner(agent: Keypair): DigestSigner {
  return {
    keyData: new Uint8Array(agent.rawPublicKey()),
    sign: (digest) => new Uint8Array(agent.sign(Buffer.from(digest))),
  };
}
