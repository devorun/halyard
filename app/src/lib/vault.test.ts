// The panel's agent rule after a lost answer, and payments without a decision of the vault. No network: the client is fake.
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { describe, expect, test } from "vitest";
import { toHex, type RuleInfo, type TxOutcome } from "../../../packages/client/src/index.ts";
import { adoptAgentRule, agentPay, revokeAgent, Vault, type DemoSetup } from "./vault.ts";

const ACCOUNT = StrKey.encodeContract(new Uint8Array(32).fill(6));
const TO = Keypair.random().publicKey();
const outcome = (o: Partial<TxOutcome> = {}): TxOutcome => ({
  hash: "ab".repeat(32), status: "SUCCESS", ledger: 1, closedAt: null, feeCharged: 1n, txResult: "txSuccess", opResult: null, returnValue: null, contractErrors: [], hostErrors: [], metrics: {}, envelopeBytes: 0, ...o,
});

/** A vault whose chain state is `ruleKeys`: rule id → public key of its agent (rule 0 is the owner's). */
function vaultWith(rules: Record<number, Keypair>, agentKey: Keypair, stuck = false) {
  const v = new Vault(new Uint8Array(32).fill(7), Keypair.random(), ACCOUNT);
  v.demo = { agentKey, agentPayer: Keypair.random(), attacker: Keypair.random(), a: TO, b: TO, c: TO } satisfies DemoSetup;
  const onChain = new Map(Object.entries(rules).map(([id, k]) => [Number(id), k]));
  const removed: number[] = [];
  Object.assign(v.client, {
    rules: async (): Promise<RuleInfo[]> => [
      { id: 0, name: "owner", context: "Default", signers: ["owner"], policies: [], validUntil: null },
      ...[...onChain].map(([id, k]) => ({ id, name: "demo agent", context: "", signers: [`External ${toHex(new Uint8Array(k.rawPublicKey()))}`], policies: [], validUntil: 900 + id })),
    ],
    removeRule: async (_o: unknown, _p: unknown, id: number) => {
      removed.push(id);
      if (!stuck) onChain.delete(id);
      return outcome();
    },
    allowlist: async () => ({ token: "", recipients: [TO] }),
    maxPayment: async () => null,
    budget: async () => ({ limit: 500n, periodLedgers: 10, spent: 0n, remaining: 500n, atLedger: 1, nextReleaseLedger: null }),
    probeAgentTransfer: async () => ({}),
  });
  return { v, removed, onChain };
}

describe("REVIEW R-01: the answer to \"add rule\" got lost", () => {
  test("revoking removes every agent rule on the chain, not only the one this tab knows", async () => {
    const key = Keypair.random();
    const { v, removed, onChain } = vaultWith({ 1: key, 2: key }, key);
    v.ruleId = 2;
    await revokeAgent(v);
    expect(removed.sort()).toEqual([1, 2]);
    expect(onChain.size).toBe(0);
    expect(v.ruleId).toBeNull();
  });
  test("revoking works when this tab knows no rule, and never claims success while a rule is left", async () => {
    const key = Keypair.random();
    const lost = vaultWith({ 1: key }, key);
    await revokeAgent(lost.v);
    expect(lost.removed).toEqual([1]);
    const stuck = vaultWith({ 1: key }, key, true);
    stuck.v.ruleId = 1;
    await expect(revokeAgent(stuck.v)).rejects.toThrow(/still has agent rules: 1/);
    expect(stuck.v.ruleId).toBe(1);
  });
  test("a rule of this agent that is on the chain already is used; another agent's is not", async () => {
    const key = Keypair.random();
    const { v } = vaultWith({ 3: Keypair.random(), 4: key }, key);
    expect(await adoptAgentRule(v, () => {})).toBe(4);
    expect(v.ruleId).toBe(4);
    expect(v.ruleValidUntil).toBe(904);
    expect(v.agent).not.toBeNull();
    const none = vaultWith({ 3: Keypair.random() }, key);
    expect(await adoptAgentRule(none.v, () => {})).toBeNull();
    expect(none.v.ruleId).toBeNull();
  });
});

describe("REVIEW R-03: no decision of the vault is not a refusal", () => {
  const pay = async (o: Partial<TxOutcome>) => {
    const { v } = vaultWith({}, Keypair.random());
    v.agent = { pay: async () => ({ outcome: outcome(o), remainingBefore: 500n }) } as unknown as Vault["agent"];
    return agentPay(v, "agent", "test", TO, 10n);
  };
  test("not confirmed in time: it can still go through", async () => {
    const r = await pay({ status: "NOT_FOUND", txResult: "?" });
    expect(r.reason?.title).toBe("No answer yet");
    expect(r.reason?.detail).toMatch(/can still go through/);
  });
  test("not taken by the network: it never reached the vault", async () => {
    const r = await pay({ status: "REJECTED_BY_RPC", txResult: "txInsufficientFee" });
    expect(r.reason?.title).toBe("Not sent");
    expect(r.reason?.detail).toMatch(/never reached the vault/);
  });
});
