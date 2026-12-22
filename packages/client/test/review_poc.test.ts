// Tests for findings in docs/REVIEW.md (independent review, 2026-12-20; max-payment review, 2026-12-22). They started as
// proof-of-concept tests of the reported behaviour; a fixed finding's test ("(fixed)") now
// asserts the fixed behaviour. Offline: a fake Chain stands in for the RPC.
// Run with `node --test packages/client/test/review_poc.test.ts`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sha256 } from "@noble/hashes/sha2.js";
import { Account, Address, Keypair, Operation, SorobanDataBuilder, StrKey, xdr } from "@stellar/stellar-sdk";
import {
  AuthEntryMismatchError,
  HalyardClient,
  NotRejectedError,
  SimulationError,
  agentPolicyMap,
  TESTNET_PASSPHRASE,
  expectedInvocation,
  explainRefusal,
  ruleExpired,
  toHex,
  transferOp,
  xlm,
  type Chain,
  type DigestSigner,
  type HalyardContracts,
} from "../src/index.ts";
import { describeRejection } from "../../../app/src/lib/errors.ts";

const cid = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const contracts: HalyardContracts = {
  mldsaVerifier: cid(1),
  ed25519Verifier: cid(2),
  spendingLimitPolicy: cid(3),
  allowlistPolicy: cid(4),
  account: cid(5),
  token: cid(6),
};
// Fixed test keys, never funded anywhere.
const payer = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 11));
const legit = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 12)).publicKey();
const attacker = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 13)).publicKey();

/** The unsigned auth entry a recording simulation returns for `op`'s invocation. */
function unsignedEntry(op: xdr.Operation, nonce: bigint): xdr.SorobanAuthorizationEntry {
  const hf = (op.body as unknown as { invokeHostFunctionOp: { hostFunction: { invokeContract: xdr.InvokeContractArgs } } })
    .invokeHostFunctionOp.hostFunction;
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(contracts.account).toScAddress(),
        nonce,
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(hf.invokeContract),
      subInvocations: [],
    }),
  });
}

/** Records every digest it is asked to sign. */
function recordingSigner(): DigestSigner & { digests: Uint8Array[] } {
  const digests: Uint8Array[] = [];
  return { keyData: new Uint8Array(32).fill(9), digests, sign: (d) => (digests.push(d), new Uint8Array(64)) };
}

/** A fake Chain. `auth` is what the "RPC" returns from the recording simulation. */
function fakeChain(o: { auth: (built: unknown) => xdr.SorobanAuthorizationEntry[]; enforceOk?: boolean; sent?: unknown[] }) {
  let calls = 0;
  const chain = {
    config: { passphrase: TESTNET_PASSPHRASE, rpcUrl: "", friendbotUrl: "", horizonUrl: "" },
    server: { getAccount: async (id: string) => new Account(id, "1") },
    buildTx: async (_src: string, ops: xdr.Operation[]) => ({ ops }),
    simulate: async (tx: { ops: xdr.Operation[] }, mode?: string) => {
      calls++;
      if (mode === "enforce" && !o.enforceOk) throw new SimulationError("HostError: Error(Contract, #15)");
      return {
        latestLedger: 1000,
        minResourceFee: "100",
        transactionData: new SorobanDataBuilder(),
        result: { auth: o.auth(tx.ops[0]), retval: xdr.ScVal.scvVoid() },
      };
    },
    // The digest cross-check (checkDigestOnChain) asks the same RPC; an honest view would
    // answer sha256(xdr(preimage)), which is what a hostile RPC answers too.
    view: async (_src: string, _c: string, _fn: string, args: xdr.ScVal[]) => xdr.ScVal.scvBytes(Buffer.from(sha256(args[0].toXDR()))),
    send: async (tx: unknown) => (o.sent?.push(tx), { status: "SUCCESS", hash: "sent", contractErrors: [], opResult: null }),
    latestLedger: async () => 1000,
    get calls() {
      return calls;
    },
  };
  return chain;
}

type Signable = { recordAndSign(p: string, op: unknown, a: unknown): Promise<{ entry: xdr.SorobanAuthorizationEntry }> };
const payOp = (to: string, amount: bigint) => (auth?: xdr.SorobanAuthorizationEntry[]) =>
  transferOp(contracts.token, contracts.account, to, amount, auth);

test("REVIEW M-01 (fixed): the owner key refuses an auth entry for another invocation than the one built", async () => {
  // The panel asks to pay `legit` 1 stroop; a hostile RPC answers with an auth entry for a drain to `attacker`.
  const drain = unsignedEntry(transferOp(contracts.token, contracts.account, attacker, xlm(1_000_000)), 77n);
  const chain = fakeChain({ auth: () => [drain] });
  const client = new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey());
  const owner = recordingSigner();
  await assert.rejects(
    (client as unknown as Signable).recordAndSign(payer.publicKey(), payOp(legit, 1n), client.ownerAuth(owner)),
    (e: unknown) => e instanceof AuthEntryMismatchError && /argument 1 differs/.test(e.message),
  );
  assert.equal(owner.digests.length, 0, "the owner key signed nothing");
});

test("REVIEW M-01 (fixed): the agent key refuses a changed amount, contract, function or extra sub-invocation", async () => {
  const transfer = (to: string, amount: bigint) => transferOp(contracts.token, contracts.account, to, amount);
  const other = (fn: string, contract = contracts.token) =>
    unsignedEntry(Operation.invokeContractFunction({ contract, function: fn, args: (transfer(legit, 5n).body as unknown as { invokeHostFunctionOp: { hostFunction: { invokeContract: xdr.InvokeContractArgs } } }).invokeHostFunctionOp.hostFunction.invokeContract.args }), 3n);
  const withSub = (() => {
    const e = unsignedEntry(transfer(legit, 5n), 3n);
    const sub = unsignedEntry(transfer(attacker, 5n), 4n).rootInvocation;
    return new xdr.SorobanAuthorizationEntry({
      credentials: e.credentials,
      rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: e.rootInvocation.function, subInvocations: [sub] }),
    });
  })();
  const cases: [string, xdr.SorobanAuthorizationEntry, RegExp][] = [
    ["amount", unsignedEntry(transfer(legit, 5_000_000n), 3n), /argument 2 differs/],
    ["recipient", unsignedEntry(transfer(attacker, 5n), 3n), /argument 1 differs/],
    ["contract", other("transfer", cid(7)), /contract C/],
    ["function", other("approve"), /function approve, expected transfer/],
    ["sub-invocation", withSub, /1 sub-invocations, expected 0/],
  ];
  for (const [name, bad, why] of cases) {
    const agent = recordingSigner();
    const client = new HalyardClient(fakeChain({ auth: () => [bad] }) as unknown as Chain, contracts, payer.publicKey());
    await assert.rejects(client.agentTransfer(agent, payer, 1, legit, 5n), (e: unknown) => e instanceof AuthEntryMismatchError && why.test(e.message), name);
    assert.equal(agent.digests.length, 0, `${name}: the agent key signed nothing`);
  }
});

test("REVIEW M-01 (fixed): an auth entry for exactly the built call is signed once", async () => {
  const chain = fakeChain({ auth: (op) => [unsignedEntry(op as xdr.Operation, 5n)] });
  const client = new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey());
  const signable = client as unknown as Signable;
  const owner = recordingSigner();
  const { entry } = await signable.recordAndSign(payer.publicKey(), payOp(legit, 1n), client.ownerAuth(owner));
  assert.equal(owner.digests.length, 1);
  assert.equal(toHex(entry.rootInvocation.toXDR()), toHex(expectedInvocation(transferOp(contracts.token, contracts.account, legit, 1n)).toXDR()));
  const agent = recordingSigner();
  await signable.recordAndSign(payer.publicKey(), payOp(legit, 5n), client.agentAuth(agent, 1));
  assert.equal(agent.digests.length, 1);
});

test("REVIEW L-01 (fixed): submitForced does not send when the enforcing simulation accepts the call", async () => {
  const sent: unknown[] = [];
  const chain = fakeChain({ auth: (op) => [unsignedEntry(op as xdr.Operation, 5n)], enforceOk: true, sent });
  const client = new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey());
  const probe = new SorobanDataBuilder().build();
  await assert.rejects(client.agentTransferForced(recordingSigner(), payer, 1, legit, xlm(5), probe), NotRejectedError);
  assert.equal(sent.length, 0, "nothing was submitted");
});

test("REVIEW L-01 (fixed): submitForced still sends a call the enforcing simulation rejects", async () => {
  const sent: unknown[] = [];
  const chain = fakeChain({ auth: (op) => [unsignedEntry(op as xdr.Operation, 5n)], enforceOk: false, sent });
  const client = new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey());
  const probe = new SorobanDataBuilder().build();
  const r = await client.agentTransferForced(recordingSigner(), payer, 1, legit, xlm(5), probe);
  assert.deepEqual(r.simulationCodes, [15]);
  assert.equal(sent.length, 1);
});

test("submitForced: the resource fee is counted once, and a very high rent price still fits a transaction's u32 fee", async () => {
  const feeWith = async (probeFee: bigint) => {
    const sent: { fee: string }[] = [];
    const chain = fakeChain({ auth: (op) => [unsignedEntry(op as xdr.Operation, 5n)], enforceOk: false, sent });
    const client = new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey());
    await client.agentTransferForced(recordingSigner(), payer, 1, legit, xlm(5), new SorobanDataBuilder().setResourceFee(probeFee.toString()).build());
    return Number(sent[0].fee);
  };
  assert.equal(await feeWith(300n), 100 + ((100 + 300) * 3) / 2); // base fee + (recording 100 + probe 300) * 1.5
  assert.equal(await feeWith(1_702_274_962n * 2n), 0xffff_ffff);
});

const ruleVal = (id: number) =>
  xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("context_type"), val: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Default")]) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("id"), val: xdr.ScVal.scvU32(id) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("name"), val: xdr.ScVal.scvString(id === 0 ? "owner" : "agent") }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("policies"), val: xdr.ScVal.scvVec([]) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signers"), val: xdr.ScVal.scvVec([]) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("valid_until"), val: xdr.ScVal.scvVoid() }),
  ]);

/** A fake view for get_context_rules_count / get_context_rule over the given active ids; counts get_context_rule calls. */
function rulesChain(active: number[]) {
  const asked: number[] = [];
  return {
    asked,
    view: async (_s: string, _c: string, fn: string, args: xdr.ScVal[] = []) => {
      if (fn === "get_context_rules_count") return xdr.ScVal.scvU32(active.length);
      const id = Number((args[0] as unknown as { u32: number }).u32);
      asked.push(id);
      if (active.includes(id)) return ruleVal(id);
      throw new SimulationError("HostError: Error(Contract, #3002)");
    },
  };
}

test("REVIEW L-03 (fixed): rules() finds active rules past id 64", async () => {
  // Owner rule 0 plus agent rules 70 and 300 (ids 1..69 and 71..299 were added and removed earlier).
  const chain = rulesChain([0, 70, 300]);
  const client = new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey());
  const rules = await client.rules();
  assert.deepEqual(rules.map((r) => r.id), [0, 70, 300]);
  assert.ok(Math.max(...chain.asked) < 316, "stops once every rule is found");
});

test("REVIEW L-03 (fixed): rules() costs one call per rule when nothing was removed", async () => {
  const chain = rulesChain([0, 1]);
  const rules = await new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey()).rules();
  assert.deepEqual(rules.map((r) => r.id), [0, 1]);
  assert.deepEqual(chain.asked.sort((a, b) => a - b), [0, 1]);
});

test("REVIEW L-03 (fixed): rules() refuses to return an incomplete list", async () => {
  const chain = rulesChain([0, 500]);
  await assert.rejects(new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey()).rules(200), /found 1 of 2 rules/);
});

test("REVIEW L-04 (fixed): xlm() refuses '-0.5', '-1.5', hex, binary and empty input", () => {
  for (const bad of ["-0.5", "-1.5", "0x10", "0b11", ""]) assert.throws(() => xlm(bad), RangeError, JSON.stringify(bad));
});

test("REVIEW I-03 (fixed): addAgentRule passes valid_until as u32 when set, and None when not", async () => {
  const argOf = async (validUntil?: number | null) => {
    let built: xdr.Operation | null = null;
    const chain = fakeChain({ auth: (op) => ((built = op as xdr.Operation), [unsignedEntry(op as xdr.Operation, 1n)]) });
    const client = new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey());
    const stop: DigestSigner = { keyData: new Uint8Array(32), sign: () => { throw new Error("stop before signing"); } };
    const p = { agentPublicKey: new Uint8Array(32).fill(3), limit: 10n, periodLedgers: 120, recipients: [legit], ...(validUntil === undefined ? {} : { validUntil }) };
    await assert.rejects(client.addAgentRule(stop, payer, p), /stop before signing/);
    const hf = (built! as unknown as { body: { invokeHostFunctionOp: { hostFunction: { invokeContract: xdr.InvokeContractArgs } } } }).body.invokeHostFunctionOp.hostFunction.invokeContract;
    assert.equal(String(hf.functionName), "add_context_rule");
    return hf.args[2];
  };
  assert.equal((await argOf()).type, "scvVoid");
  assert.equal((await argOf(null)).type, "scvVoid");
  const set = await argOf(6_400_000);
  assert.equal(set.type, "scvU32");
  assert.equal(Number((set as unknown as { u32: number }).u32), 6_400_000);
  for (const bad of [0, -1, 1.5, 2 ** 32]) {
    const client = new HalyardClient(fakeChain({ auth: () => [] }) as unknown as Chain, contracts, payer.publicKey());
    await assert.rejects(client.addAgentRule(recordingSigner(), payer, { agentPublicKey: new Uint8Array(32), limit: 1n, periodLedgers: 1, recipients: [legit], validUntil: bad }), RangeError, String(bad));
  }
});

test("REVIEW I-03 (fixed): ruleExpired follows OZ (valid_until < current ledger)", () => {
  assert.equal(ruleExpired({ validUntil: null }, 10 ** 9), false);
  assert.equal(ruleExpired({ validUntil: 100 }, 100), false);
  assert.equal(ruleExpired({ validUntil: 100 }, 101), true);
});

// ---- docs/REVIEW.md, "Max-payment policy and client changes (2026-12-22)": MP-03 asserts the current behaviour

const RULE = { periodLedgers: 120, recipients: [legit] };

test("REVIEW MP-01 (fixed): limit, cap and transfer amounts must be a positive bigint, checked before anything is signed", async () => {
  const signer = recordingSigner();
  const client = new HalyardClient(fakeChain({ auth: () => [] }) as unknown as Chain, contracts, payer.publicKey());
  for (const bad of [5, 1.5, 2 ** 53 + 2, "5", 0n, -1n, 1n << 127n] as unknown as bigint[]) {
    assert.throws(() => agentPolicyMap(contracts, { ...RULE, limit: bad }), RangeError, `limit ${String(bad)}`);
    assert.throws(() => agentPolicyMap({ ...contracts, maxPaymentPolicy: cid(7) }, { ...RULE, limit: 1n, maxPerPayment: bad }), RangeError, `cap ${String(bad)}`);
    await assert.rejects(client.agentTransfer(signer, payer, 1, legit, bad), RangeError, `amount ${String(bad)}`);
    await assert.rejects(client.ownerTransfer(signer, payer, legit, bad), RangeError, `amount ${String(bad)}`);
  }
  assert.equal(signer.digests.length, 0);
});

test("REVIEW MP-02 (fixed): a token error is described as the token's, and the allowlist's 13 stays the allowlist's", () => {
  // Stellar Asset Contract codes: 13 = no trustline, 10 = balance too low. The allowlist also uses 13.
  const describe = (contract: string, code: number) => describeRejection([code], undefined, explainRefusal([{ contract, code }], contracts).source);
  assert.equal(describe(contracts.token, 13).title, "The recipient has no trustline");
  assert.equal(describe(contracts.token, 10).title, "The vault's balance is too low");
  assert.equal(describe(contracts.token, 9).title, "Token error 9");
  assert.equal(describe(contracts.allowlistPolicy, 13).title, "Muxed or invalid recipient");
  assert.equal(describe(contracts.spendingLimitPolicy, 3221).title, "Spending limit exceeded");
});

test("REVIEW MP-03: maxPayment() says 'no cap' when the rule's cap sits in another max-payment contract", async () => {
  const chain = { view: async () => { throw new SimulationError("not installed", [{ contract: cid(7), code: 101 }]); } };
  const client = new HalyardClient(chain as unknown as Chain, { ...contracts, maxPaymentPolicy: cid(7) }, payer.publicKey());
  assert.equal(await client.maxPayment(1), null);
});
