// Offline unit tests for the client helpers (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Address, Keypair, SorobanDataBuilder, StrKey, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { SimulationError, agentPolicyMap, agentSigner, formatXlm, unionFootprint, xlm, type HalyardContracts } from "../src/index.ts";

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

const contractId = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const CONTRACTS: HalyardContracts = {
  mldsaVerifier: contractId(1),
  ed25519Verifier: contractId(2),
  spendingLimitPolicy: contractId(9),
  allowlistPolicy: contractId(3),
  maxPaymentPolicy: contractId(5),
  account: contractId(7),
  token: contractId(8),
};
const RULE = { limit: xlm(50), periodLedgers: 120, recipients: [Keypair.fromRawEd25519Seed(Buffer.alloc(32, 4)).publicKey()] };

test("agentPolicyMap without maxPerPayment is byte-for-byte the two-policy map of earlier versions", () => {
  // The construction used before the max-payment policy existed (spending limit + allowlist only).
  const sym = (k: string) => xdr.ScVal.scvSymbol(k);
  const field = (k: string, v: xdr.ScVal) => new xdr.ScMapEntry({ key: sym(k), val: v });
  const spending = xdr.ScVal.scvMap([field("period_ledgers", xdr.ScVal.scvU32(120)), field("spending_limit", nativeToScVal(xlm(50), { type: "i128" }))]);
  const allowlist = xdr.ScVal.scvMap([
    field("recipients", xdr.ScVal.scvVec(RULE.recipients.map((r) => Address.fromString(r).toScVal()))),
    field("token", Address.fromString(CONTRACTS.token).toScVal()),
  ]);
  // allowlist (0x03…) sorts before the spending limit (0x09…).
  const old = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: Address.fromString(CONTRACTS.allowlistPolicy).toScVal(), val: allowlist }),
    new xdr.ScMapEntry({ key: Address.fromString(CONTRACTS.spendingLimitPolicy).toScVal(), val: spending }),
  ]);
  for (const p of [RULE, { ...RULE, maxPerPayment: null }, { ...RULE, maxPerPayment: undefined }]) {
    assert.equal(agentPolicyMap(CONTRACTS, p).toXDR("base64"), old.toXDR("base64"));
  }
  // No max-payment contract configured: still fine without a cap.
  const { maxPaymentPolicy: _, ...without } = CONTRACTS;
  assert.equal(agentPolicyMap(without, RULE).toXDR("base64"), old.toXDR("base64"));
});

test("agentPolicyMap with maxPerPayment adds the max-payment policy, keys sorted", () => {
  const map = agentPolicyMap(CONTRACTS, { ...RULE, maxPerPayment: xlm(10) });
  assert.equal(map.type, "scvMap");
  const keys = (map.type === "scvMap" ? (map.map ?? []) : []).map((e) => Address.fromScVal(e.key).toString());
  assert.deepEqual(keys, [CONTRACTS.allowlistPolicy, CONTRACTS.maxPaymentPolicy, CONTRACTS.spendingLimitPolicy]);
  const native = scValToNative(map) as Record<string, { max_payment?: bigint }>;
  assert.equal(native[CONTRACTS.maxPaymentPolicy!].max_payment, 100_000_000n);
  // i128::MAX is accepted (the contract accepts any cap > 0).
  const top = (1n << 127n) - 1n;
  assert.ok(agentPolicyMap(CONTRACTS, { ...RULE, maxPerPayment: top }));
});

test("agentPolicyMap refuses a cap of 0, a negative cap, one above i128 and a cap without the policy contract", () => {
  for (const bad of [0n, -1n, 1n << 127n]) {
    assert.throws(() => agentPolicyMap(CONTRACTS, { ...RULE, maxPerPayment: bad }), RangeError, String(bad));
  }
  assert.throws(() => agentPolicyMap(CONTRACTS, { ...RULE, maxPerPayment: 5 as unknown as bigint }), RangeError);
  const { maxPaymentPolicy: _, ...without } = CONTRACTS;
  assert.throws(() => agentPolicyMap(without, { ...RULE, maxPerPayment: xlm(1) }), /max-payment policy contract/);
});
