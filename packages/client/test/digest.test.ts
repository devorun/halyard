// Off-chain checks of the hand-written digest and encoding code against
// Starseal's vectors (auth digests from OZ's own stellar-accounts 0.8.0
// AuthDigestPreimage::digest; ML-DSA signatures from @noble/post-quantum).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { xdr } from "@stellar/stellar-sdk";
import { authDigest, authDigestPreimageXdr } from "../src/auth.ts";
import { CONTEXT, encodeSigData } from "../src/mldsa.ts";

const root = new URL("../../../test-vectors/starseal/", import.meta.url);
const digestDoc = JSON.parse(readFileSync(new URL("auth-digest.json", root), "utf8"));
const mldsaDoc = JSON.parse(readFileSync(new URL("ml-dsa.json", root), "utf8"));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const unhex = (s: string) => Uint8Array.from(Buffer.from(s, "hex"));

test("auth-digest vectors come from stellar-accounts 0.8.0", () => {
  assert.match(digestDoc.generator, /stellar-accounts 0\.8\.0/);
  assert.ok(digestDoc.vectors.length >= 5);
});

for (const v of digestDoc.vectors) {
  test(`positive: preimage XDR and digest match OZ for "${v.name}"`, () => {
    const payload = unhex(v.signature_payload);
    assert.equal(hex(authDigestPreimageXdr(v.account, payload, v.context_rule_ids)), v.preimage_xdr);
    assert.equal(hex(authDigest(v.account, payload, v.context_rule_ids)), v.digest);
  });

  test(`negative: any changed field changes the digest for "${v.name}"`, () => {
    const payload = unhex(v.signature_payload);
    const flipped = payload.slice();
    flipped[0] ^= 1;
    assert.notEqual(hex(authDigest(v.account, flipped, v.context_rule_ids)), v.digest);
    const otherIds = [...v.context_rule_ids];
    otherIds[0] = otherIds[0] === 0 ? 1 : 0;
    assert.notEqual(hex(authDigest(v.account, payload, otherIds)), v.digest);
    const other = digestDoc.vectors.find((w: { account: string }) => w.account !== v.account).account;
    assert.notEqual(hex(authDigest(other, payload, v.context_rule_ids)), v.digest);
    // Neither the raw host payload nor the 0.7.x digest,
    // sha256(payload || xdr(rule ids)), may equal the 0.8.0 digest.
    assert.notEqual(hex(payload), v.digest);
    const ids = xdr.ScVal.scvVec(v.context_rule_ids.map((id: number) => xdr.ScVal.scvU32(id))).toXDR();
    assert.notEqual(hex(sha256(Buffer.concat([payload, ids]))), v.digest);
  });
}

test("ML-DSA-65 sig_data encoding and context match Starseal vectors", () => {
  assert.equal(mldsaDoc.context, "nido-mldsa-v1");
  const v65 = mldsaDoc.vectors.filter((v: { level: string }) => v.level === "ml-dsa-65");
  assert.ok(v65.length >= 2);
  for (const v of v65) {
    const pk = unhex(v.public_key);
    const sig = unhex(v.signature);
    const digest = unhex(v.digest);
    assert.equal(hex(encodeSigData(pk, sig)), v.sig_data, `${v.name}: sig_data bytes`);
    assert.equal(ml_dsa65.verify(sig, digest, pk, { context: CONTEXT }), v.valid, `${v.name}: verify`);
  }
});
