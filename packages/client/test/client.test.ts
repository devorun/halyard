// Offline unit tests for the client helpers (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { SimulationError, agentSigner, formatXlm, unionFootprint, xlm } from "../src/index.ts";

test("xlm and formatXlm round-trip with 7 decimals", () => {
  assert.equal(xlm(50), 500_000_000n);
  assert.equal(xlm("0.0000001"), 1n);
  assert.equal(xlm("12.5"), 125_000_000n);
  assert.equal(formatXlm(9_550_000_000n), "955");
  assert.equal(formatXlm(1n), "0.0000001");
  assert.throws(() => xlm("1.00000001"), /at most 7 decimals/);
  assert.equal(xlm("007"), 70_000_000n);
  assert.equal(xlm("1.0"), 10_000_000n);
});

test("xlm is strict: only positive decimal amounts with at most 7 decimals", () => {
  for (const bad of ["-0.5", "-1", "+1", "0x10", "0b11", "0o7", "", " ", " 1", "1 ", "1 000", "1,5", ".5", "5.", "1e3", "Infinity", "NaN", "0", "0.0000000", "1.2.3", "１"]) {
    assert.throws(() => xlm(bad), RangeError, JSON.stringify(bad));
  }
  for (const bad of [-1, 0, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 1e21]) assert.throws(() => xlm(bad), RangeError, String(bad));
  assert.equal(xlm(1), 10_000_000n);
});

test("agentSigner: key_data is the raw Ed25519 key, sig_data a 64-byte signature over the digest", () => {
  const kp = Keypair.random();
  const s = agentSigner(kp);
  const digest = new Uint8Array(32).fill(7);
  const sig = s.sign(digest);
  assert.equal(s.keyData.length, 32);
  assert.equal(Buffer.from(s.keyData).toString("hex"), Buffer.from(kp.rawPublicKey()).toString("hex"));
  assert.equal(sig.length, 64);
  assert.ok(kp.verify(Buffer.from(digest), Buffer.from(sig)));
  const other = new Uint8Array(32).fill(8);
  assert.ok(!kp.verify(Buffer.from(other), Buffer.from(sig)));
});

test("SimulationError extracts contract error codes from the RPC error text", () => {
  const e = new SimulationError("HostError: Error(Contract, #3221)\n ... Error(Auth, InvalidAction) ... Error(Contract, #15)");
  assert.deepEqual(e.contractCodes, [3221, 15]);
  assert.deepEqual(new SimulationError("no codes").contractCodes, []);
});

test("unionFootprint keeps every key once and read-write wins over read-only", () => {
  const key = (n: number) =>
    xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromRawEd25519Seed(Buffer.alloc(32, n)).xdrPublicKey() }));
  const a = new SorobanDataBuilder().setFootprint([key(1), key(2)], [key(3)]).build();
  const b = new SorobanDataBuilder().setFootprint([key(3), key(4)], [key(2)]).build();
  const u = unionFootprint(a, b);
  const ids = (ks: xdr.LedgerKey[]) => ks.map((k) => Buffer.from(k.toXDR()).toString("base64")).sort();
  assert.deepEqual(ids(u.readWrite), ids([key(2), key(3)]));
  assert.deepEqual(ids(u.readOnly), ids([key(1), key(4)]));
});
