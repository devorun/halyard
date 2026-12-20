// Landing / proof page data: the hand-written XDR in live.ts against the Stellar SDK, and the proof
// record transforms in proof-runs.ts against docs/proof/.
import { readFileSync, readdirSync } from "node:fs";
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, test } from "vitest";
import { balanceFromEntryXdr, balanceKeyXdr, contractIdBytes, stroopsToXlm, toBase64 } from "./live.ts";
import { amountOf, demoRun, panelRun, recipientOf, shortAction, splitErrorName, summary, xlmToStroops } from "./proof-runs.ts";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const latest = read("docs/proof/latest.json");
const TOKEN = latest.contracts.nativeXlmSac as string;
const VAULT = latest.contracts.account as string;

function sdkKeyParts(token: string, holder: string) {
  return {
    contract: new Address(token).toScAddress(),
    key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Balance"), new Address(holder).toScVal()]),
    durability: xdr.ContractDataDurability.persistent,
  };
}
const sdkKey = (token: string, holder: string) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData(sdkKeyParts(token, holder)));

describe("live.ts XDR", () => {
  test("contract StrKey decodes to the same 32 bytes as the SDK", () => {
    const sdk = (new Address(VAULT).toScAddress() as unknown as { contractId: { value: Uint8Array } }).contractId.value;
    expect(Buffer.from(contractIdBytes(VAULT)).equals(Buffer.from(sdk))).toBe(true);
    expect(() => contractIdBytes(VAULT.slice(0, -1) + (VAULT.endsWith("A") ? "B" : "A"))).toThrow();
    expect(() => contractIdBytes("GAHEEK4OMJH7BZNVSDC5PG2FGXQ3336B4ROILU2RDGEZ7AIWFZRFES5N")).toThrow();
  });

  test("balance LedgerKey equals the SDK's encoding", () => {
    expect(toBase64(balanceKeyXdr(TOKEN, VAULT))).toBe(sdkKey(TOKEN, VAULT).toXDR("base64"));
  });

  test("balance is read from an SDK-encoded LedgerEntryData", () => {
    const amount = 9_550_000_000n + (5n << 64n);
    const val = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(amount, { type: "i128" }) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("authorized"), val: xdr.ScVal.scvBool(true) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("clawback"), val: xdr.ScVal.scvBool(false) }),
    ]);
    const data = xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({ ext: xdr.ExtensionPoint.v0(), ...sdkKeyParts(TOKEN, VAULT), val }));
    expect(balanceFromEntryXdr(data.toXDR("base64"), TOKEN, VAULT)).toBe(amount);
  });

  test("stroops format", () => {
    expect(stroopsToXlm("9550000000")).toBe("955");
    expect(stroopsToXlm(12_345_678n)).toBe("1.2345678");
    expect(stroopsToXlm(10_000_000_000_000n)).toBe("1,000,000");
  });
});

describe("proof-runs.ts", () => {
  test("helpers", () => {
    expect(splitErrorName("SpendingLimitExceeded (OZ spending limit)")).toEqual(["SpendingLimitExceeded", "OZ spending limit"]);
    expect(shortAction("Stolen key: whole balance (955 XLM) to A")).toBe("Stolen key: whole balance to A");
    expect(amountOf("Stolen key: whole balance (955 XLM) to the attacker")).toBe("955");
    expect(amountOf("Owner adds the agent rule (50 XLM / 120 ledgers, recipients A and B), ML-DSA-65 signature")).toBeNull();
    expect(recipientOf("Agent pays B 25 XLM", latest.addresses)).toBe(latest.addresses.recipientB);
    expect(recipientOf("Agent pays A's muxed M address 1 XLM", latest.addresses)).toBe(latest.addresses.recipientAMuxed);
  });

  test("reference run: every row, results and error codes", () => {
    const run = demoRun(latest, "reference", "latest.json");
    expect(run.rows).toHaveLength(latest.summary.steps);
    expect(run.rows.every((r) => r.actual === r.expected)).toBe(true);
    const rejected = run.rows.filter((r) => r.expected === "❌");
    expect(rejected).toHaveLength(latest.summary.expectedRejections);
    expect(rejected.every((r) => r.code !== null && r.reason !== null)).toBe(true);
  });

  test("summary: hero feed in story order with the budget after each step", () => {
    const s = summary(latest, "latest.json");
    // A 20 ✅ → B 25 ✅ → A 10 more ❌ (limit) → C 5 ❌ (list) → stolen key ❌ ❌ → revoke ✅ → after revoke ❌
    expect(s.feed.map((f) => [f.actor, f.ok, f.code])).toEqual([
      ["agent", true, null],
      ["agent", true, null],
      ["agent", false, 3221],
      ["agent", false, 15],
      ["attacker", false, 3221],
      ["attacker", false, 15],
      ["owner", true, null],
      ["agent", false, 3000],
    ]);
    expect(s.feed.map((f) => stroopsToXlm(f.budgetLeft))).toEqual(["30", "5", "5", "5", "5", "5", "5", "5"]);
    expect(s.feed.map((f) => f.revoked)).toEqual([false, false, false, false, false, false, true, true]);
    expect(s.limitStroops).toBe("500000000");
    for (const f of s.feed.filter((x) => x.actor !== "owner")) {
      expect(f.to).toMatch(/^[GCMW][A-Z2-7]+$/);
      expect(f.amount).toMatch(/^[\d,.]+$/);
    }
    expect(s.revokeTx).toMatch(/^[0-9a-f]{64}$/);
  });

  test("xlmToStroops", () => {
    expect(xlmToStroops("50")).toBe(500_000_000n);
    expect(xlmToStroops("1,000.5")).toBe(10_005_000_000n);
    expect(xlmToStroops("0.0000001")).toBe(1n);
    expect(() => xlmToStroops("1.00000001")).toThrow();
  });

  test("panel e2e record", () => {
    const name = readdirSync(new URL("docs/proof/", root)).find((f) => f.startsWith("panel-e2e-"))!;
    const run = panelRun(read(`docs/proof/${name}`), name);
    expect(run.rows.length).toBeGreaterThan(0);
    expect(run.rows.filter((r) => r.expected === "❌").every((r) => r.code !== null && r.reason)).toBe(true);
  });
});
