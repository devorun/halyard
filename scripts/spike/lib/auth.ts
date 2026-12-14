// Client side of OpenZeppelin stellar-accounts 0.8.0 external-signer auth.
//
// - signature_payload: what the Soroban host hands to __check_auth. Computed by the
//   SDK's authorizeEntry() (sha256 of the entry's HashIdPreimage) and passed to our
//   signing callback.
// - authDigest: what an External signer actually signs in OZ 0.8.0
//   sha256(xdr(AuthDigestPreimage{account, context_rule_ids, signature_payload}))
// - authPayload: the ScVal placed in credentials.signature
//   AuthPayload{context_rule_ids, signers: Map<Signer, Bytes>}
//
// Byte layout follows OZ's packages/accounts/src/smart_account/storage.rs (v0.8.0)
// and is checked against vectors from OZ's own AuthDigestPreimage::digest.
import { sha256 } from "@noble/hashes/sha2.js";
import { Address, xdr } from "@stellar/stellar-sdk";

const MAX_U32 = 0xffff_ffff;

function field(name: string, val: xdr.ScVal): xdr.ScMapEntry {
  return new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val });
}

function checkRuleIds(ids: readonly number[]): void {
  for (const id of ids) {
    if (!Number.isInteger(id) || id < 0 || id > MAX_U32) throw new TypeError(`rule id ${id} is not a u32`);
  }
}

/** ScVal of AuthDigestPreimage. Keys in ascending order, as #[contracttype] structs encode. */
export function authDigestPreimage(
  account: string,
  signaturePayload: Uint8Array,
  contextRuleIds: readonly number[],
): xdr.ScVal {
  if (signaturePayload.length !== 32) throw new TypeError("signature payload must be 32 bytes");
  checkRuleIds(contextRuleIds);
  return xdr.ScVal.scvMap([
    field("account", Address.fromString(account).toScVal()),
    field("context_rule_ids", xdr.ScVal.scvVec(contextRuleIds.map((id) => xdr.ScVal.scvU32(id)))),
    field("signature_payload", xdr.ScVal.scvBytes(Buffer.from(signaturePayload))),
  ]);
}

/** XDR bytes of AuthDigestPreimage. */
export function authDigestPreimageXdr(
  account: string,
  signaturePayload: Uint8Array,
  contextRuleIds: readonly number[],
): Uint8Array {
  return new Uint8Array(authDigestPreimage(account, signaturePayload, contextRuleIds).toXDR());
}

/** The 32-byte digest an OZ 0.8.0 account passes to its external verifier. */
export function authDigest(
  account: string,
  signaturePayload: Uint8Array,
  contextRuleIds: readonly number[],
): Uint8Array {
  return sha256(authDigestPreimageXdr(account, signaturePayload, contextRuleIds));
}

/** ScVal of Signer::External(verifier, key_data). */
export function externalSigner(verifier: string, keyData: Uint8Array): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("External"),
    Address.fromString(verifier).toScVal(),
    xdr.ScVal.scvBytes(Buffer.from(keyData)),
  ]);
}

/** ScVal of AuthPayload with a single external signer. */
export function authPayload(
  verifier: string,
  keyData: Uint8Array,
  sigData: Uint8Array,
  contextRuleIds: readonly number[],
): xdr.ScVal {
  checkRuleIds(contextRuleIds);
  return xdr.ScVal.scvMap([
    field("context_rule_ids", xdr.ScVal.scvVec(contextRuleIds.map((id) => xdr.ScVal.scvU32(id)))),
    field(
      "signers",
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: externalSigner(verifier, keyData), val: xdr.ScVal.scvBytes(Buffer.from(sigData)) }),
      ]),
    ),
  ]);
}
