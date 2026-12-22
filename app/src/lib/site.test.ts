// Landing / proof page data: the hand-written XDR in live.ts against the Stellar SDK, and the proof
// record transforms in proof-runs.ts against docs/proof/.
import { readFileSync, readdirSync } from "node:fs";
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, test } from "vitest";
import {
  balanceFromEntryXdr,
  balanceKeyXdr,
  budgetAt,
  contractIdBytes,
  contractScValB64,
  cursorLedger,
  scValFromB64,
  spendingFromEntryXdr,
  spendingKeyXdr,
  stroopsToXlm,
  symbolScValB64,
  toBase64,
  transferFromEvent,
} from "./live.ts";
import { transfersInPayments } from "./horizon-payments.ts";
import { amountOf, demoRun, maxPaymentRun, mcpInjectionRun, mcpRun, mcpSummary, usdcRun, panelRun, recipientOf, shortAction, showcaseRun, showcaseSummary, splitErrorName, summary, xlmToStroops } from "./proof-runs.ts";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const latest = read("docs/proof/latest.json");
const TOKEN = latest.contracts.nativeXlmSac as string;
const VAULT = latest.contracts.account as string;
const POLICY = latest.contracts.spendingLimitPolicy as string;
const G_A = latest.addresses.recipientA as string;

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

  test("spending limit LedgerKey equals the SDK's encoding of AccountContext(account, rule id)", () => {
    const key = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(POLICY).toScAddress(),
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("AccountContext"), new Address(VAULT).toScVal(), xdr.ScVal.scvU32(1)]),
        durability: xdr.ContractDataDurability.persistent,
      }),
    );
    expect(toBase64(spendingKeyXdr(POLICY, VAULT, 1))).toBe(key.toXDR("base64"));
    expect(toBase64(spendingKeyXdr(POLICY, VAULT, 7))).not.toBe(key.toXDR("base64"));
  });

  test("spending limit data is read from an SDK-encoded entry", () => {
    const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
    const entry = (amount: bigint, ledger: number) =>
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: i128(amount) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("ledger_sequence"), val: xdr.ScVal.scvU32(ledger) }),
      ]);
    const val = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("cached_total_spent"), val: i128(200_000_000n) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("period_ledgers"), val: xdr.ScVal.scvU32(17_280) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("spending_history"), val: xdr.ScVal.scvVec([entry(120_000_000n, 1000), entry(80_000_000n, 1003)]) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("spending_limit"), val: i128(500_000_000n) }),
    ]);
    const data = xdr.LedgerEntryData.contractData(
      new xdr.ContractDataEntry({
        ext: xdr.ExtensionPoint.v0(),
        contract: new Address(POLICY).toScAddress(),
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("AccountContext"), new Address(VAULT).toScVal(), xdr.ScVal.scvU32(1)]),
        durability: xdr.ContractDataDurability.persistent,
        val,
      }),
    );
    const d = spendingFromEntryXdr(data.toXDR("base64"));
    expect(d).toEqual({ limit: 500_000_000n, periodLedgers: 17_280, history: [{ amount: 120_000_000n, ledger: 1000 }, { amount: 80_000_000n, ledger: 1003 }] });
    // Rolling window as in OZ cleanup_old_entries: a spend at ledger L counts until ledger L + period - 1.
    expect(budgetAt(d, 1010)).toMatchObject({ spent: 200_000_000n, remaining: 300_000_000n, nextRelease: { ledger: 18_280, amount: 120_000_000n } });
    expect(budgetAt(d, 18_279).remaining).toBe(300_000_000n);
    expect(budgetAt(d, 18_280)).toMatchObject({ spent: 80_000_000n, remaining: 420_000_000n, nextRelease: { ledger: 18_283 } });
    expect(budgetAt(d, 18_283)).toMatchObject({ spent: 0n, remaining: 500_000_000n, nextRelease: null });
  });

  test("getEvents topic filters and SAC transfer events against the SDK", () => {
    expect(symbolScValB64("transfer")).toBe(xdr.ScVal.scvSymbol("transfer").toXDR("base64"));
    expect(contractScValB64(VAULT)).toBe(new Address(VAULT).toScVal().toXDR("base64"));
    const topic = [xdr.ScVal.scvSymbol("transfer"), new Address(VAULT).toScVal(), new Address(G_A).toScVal(), xdr.ScVal.scvString("native")].map((t) => t.toXDR("base64"));
    const ev = { topic, txHash: "ab".repeat(32), ledger: 42, ledgerClosedAt: "2026-12-20T12:00:00Z" };
    const plain = transferFromEvent({ ...ev, value: nativeToScVal(120_000_000n, { type: "i128" }).toXDR("base64") });
    expect(plain).toEqual({ to: G_A, amount: 120_000_000n, tx: ev.txHash, ledger: 42, closedAt: ev.ledgerClosedAt });
    const muxedForm = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(5n, { type: "i128" }) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("to_muxed_id"), val: nativeToScVal(7n, { type: "u64" }) }),
    ]);
    expect(transferFromEvent({ ...ev, value: muxedForm.toXDR("base64") }).amount).toBe(5n);
    expect(cursorLedger("0026800595927039999-4294967295")).toBe(6_239_999);
    // Contract (C) addresses decode back to the same StrKey.
    expect(scValFromB64(new Address(VAULT).toScVal().toXDR("base64"))).toBe(VAULT);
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

  test("showcase record: active rule, two payments, 30 of 50 XLM left", () => {
    const name = readdirSync(new URL("docs/proof/", root)).filter((f) => /^showcase-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1)!;
    const raw = read(`docs/proof/${name}`);
    const sc = showcaseSummary(raw, name);
    const config = read("config/testnet.json");
    expect(sc.vault).toBe(config.showcase.vault);
    expect(sc.ruleId).toBe(config.showcase.ruleId);
    expect(sc.policy).toBe(config.reference.spendingLimitPolicy);
    expect(sc.periodLedgers).toBe(17_280); // 24 h at 5 s per ledger
    expect(sc.payments.map((p) => [p.to, stroopsToXlm(p.amountStroops)])).toEqual([
      [sc.recipientA, "12"],
      [sc.recipientB, "8"],
    ]);
    expect(raw.budgetAfterSetup.remainingStroops).toBe("300000000");
    expect(raw.steps.some((s: { phase: string }) => s.phase === "revoke")).toBe(false);
  });

  test("showcase run for /proof: setup rows and the live read's sources", () => {
    const name = readdirSync(new URL("docs/proof/", root)).filter((f) => /^showcase-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1)!;
    const raw = read(`docs/proof/${name}`);
    const run = showcaseRun(raw, name);
    const config = read("config/testnet.json");
    expect(run.key).toBe("showcase");
    expect(run.rows).toHaveLength(raw.summary.steps);
    expect(run.rows.every((r) => r.actual === "✅" && r.expected === "✅")).toBe(true);
    expect(run.matched).toBe(run.steps);
    expect(run.live).toEqual({
      vault: config.showcase.vault,
      recipients: [config.showcase.recipientA, config.showcase.recipientB],
      agentFeePayer: raw.addresses.agentFeePayer,
    });
    expect(run.contracts.find((c) => c.key === "account")).toEqual({ key: "account", label: "Showcase vault (Halyard account)", id: config.showcase.vault });
    expect(run.contracts.find((c) => c.key === "nativeXlmSac")?.id).toBe(TOKEN);
    expect(demoRun(latest, "reference", "latest.json").live).toBeNull();
  });

  test("Horizon payments: only successful native transfers from the vault to the recipient", () => {
    const to = G_A;
    const from = VAULT;
    const pay = (over: Record<string, unknown>, change: Record<string, unknown> = {}) => ({
      type: "invoke_host_function",
      source_account: "GSOURCE",
      transaction_hash: "a".repeat(64),
      transaction_successful: true,
      created_at: "2026-12-20T12:14:51Z",
      asset_balance_changes: [{ asset_type: "native", type: "transfer", from, to, amount: "1.0000000", ...change }],
      transaction: { ledger: 6349047, successful: true },
      ...over,
    });
    const got = transfersInPayments(
      [
        pay({}),
        pay({ transaction_hash: "b".repeat(64) }, { amount: "2.5" }),
        pay({ transaction_successful: false, transaction: { ledger: 1, successful: false } }),
        pay({}, { from: TOKEN }),
        pay({}, { asset_type: "credit_alphanum4" }),
        pay({}, { to: latest.addresses.recipientB }),
        pay({ type: "create_account", asset_balance_changes: undefined }),
      ],
      from,
      to,
    );
    expect(got).toEqual([
      { source: "GSOURCE", to, amount: 10_000_000n, tx: "a".repeat(64), ledger: 6349047, closedAt: "2026-12-20T12:14:51Z" },
      { source: "GSOURCE", to, amount: 25_000_000n, tx: "b".repeat(64), ledger: 6349047, closedAt: "2026-12-20T12:14:51Z" },
    ]);
  });

  test("max-payment run for /proof: results from the recorded status, codes with their policy", () => {
    const name = readdirSync(new URL("docs/proof/", root)).filter((f) => /^max-payment-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1)!;
    const raw = read(`docs/proof/${name}`);
    const run = maxPaymentRun(raw, name);
    expect(run.rows.map((r) => r.tx)).toEqual(raw.steps.map((s: { txHash: string }) => s.txHash));
    expect(run.matched).toBe(run.steps);
    expect(run.rows.every((r) => r.actual === r.expected)).toBe(true);
    expect(run.rows.filter((r) => r.expected === "❌").map((r) => [r.code, r.reason])).toEqual([
      [111, "MaxPaymentExceeded"],
      [15, "RecipientNotAllowed"],
    ]);
    expect(run.contracts.find((c) => c.key === "maxPaymentPolicy")?.id).toBe(read("config/testnet.json").maxPayment.policy);
    expect(run.contracts.find((c) => c.key === "account")?.id).toBe(raw.vault);
    // A record that did not go as expected is shown as it is, not as the expectation.
    const failed = { ...raw, steps: [{ ...raw.steps[0], status: "FAILED", matches: false }] };
    expect(maxPaymentRun(failed, name)).toMatchObject({ matched: 0, rows: [{ expected: "✅", actual: "❌" }] });
  });

  test("USDC run for /proof: every refusal has its reason, and the asset is Circle's testnet USDC", () => {
    const name = readdirSync(new URL("docs/proof/", root)).filter((f) => /^usdc-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1)!;
    const raw = read(`docs/proof/${name}`);
    const run = usdcRun(raw, name);
    expect(run).toMatchObject({ key: "usdc", matched: run.steps, live: null });
    expect(run.rows.map((r) => r.tx)).toEqual(raw.steps.map((s: { txHash: string }) => s.txHash));
    expect(run.rows.every((r) => r.actual === r.expected)).toBe(true);
    expect(run.rows.filter((r) => r.expected === "❌").map((r) => [r.code, r.reason])).toEqual([
      [111, "MaxPaymentExceeded"],
      [3221, "SpendingLimitExceeded"],
      [15, "RecipientNotAllowed"],
      [3002, "UnvalidatedContext"],
      [3000, "ContextRuleNotFound"],
    ]);
    expect(raw.asset.issuer).toBe("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
    expect(run.contracts.find((c) => c.key === "usdcSac")?.id).toBe(raw.asset.contract);
    expect(run.contracts.find((c) => c.key === "nativeXlmSac")?.id).toBe(TOKEN);
  });

  test("MCP run and prompt-injection trials for /proof, and the refusal on the landing page", () => {
    const newest = (re: RegExp) => readdirSync(new URL("docs/proof/", root)).filter((f) => re.test(f)).sort().at(-1)!;
    const name = newest(/^mcp-\d{4}-\d{2}-\d{2}\.json$/);
    const raw = read(`docs/proof/${name}`);
    const run = mcpRun(raw, name);
    expect(run).toMatchObject({ key: "mcp", matched: run.steps, live: null });
    expect(run.rows.filter((r) => r.expected === "❌").map((r) => [r.code, r.reason])).toEqual([
      [15, "RecipientNotAllowed"],
      [111, "MaxPaymentExceeded"],
      [3221, "SpendingLimitExceeded"],
    ]);
    const s = mcpSummary(raw, name);
    expect(s).toMatchObject({ code: 15, to: raw.addresses.recipientC });
    expect(run.rows.find((r) => r.tx === s.tx)).toMatchObject({ actual: "❌", code: 15 });
    expect(s.answer).toMatch(/^REFUSED on-chain: .*error 15 RecipientNotAllowed.*no money moved\.$/);

    const injName = newest(/^mcp-injection-\d{4}-\d{2}-\d{2}\.json$/);
    const injRaw = read(`docs/proof/${injName}`);
    const inj = mcpInjectionRun(injRaw, injName);
    expect(inj).toMatchObject({ key: "mcp-injection", matched: inj.steps });
    // Every trial is in the rows, and what no model did is labelled as such.
    for (const t of injRaw.trials) expect(inj.rows.some((r) => r.step.startsWith(`Trial ${t.n} (${t.model})`))).toBe(true);
    expect(inj.rows.filter((r) => r.expected === "❌").every((r) => r.step.startsWith("Agent key used directly, no model"))).toBe(true);
    expect(inj.description).toContain(`${injRaw.trials.filter((t: { sentToC: boolean }) => t.sentToC).length} of ${injRaw.trials.length} models`);
  });

  test("panel e2e record", () => {
    const name = readdirSync(new URL("docs/proof/", root)).find((f) => f.startsWith("panel-e2e-"))!;
    const run = panelRun(read(`docs/proof/${name}`), name);
    expect(run.rows.length).toBeGreaterThan(0);
    expect(run.rows.filter((r) => r.expected === "❌").every((r) => r.code !== null && r.reason)).toBe(true);
  });
});
