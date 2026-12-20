// Proof-of-concept tests for findings in docs/REVIEW.md (independent review, 2026-12-20).
// Offline: a fake Chain stands in for the RPC. They document current behaviour; they do not
// change it. Run with `node --test packages/client/test/review_poc.test.ts`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sha256 } from "@noble/hashes/sha2.js";
import { Account, Address, Keypair, SorobanDataBuilder, StrKey, xdr } from "@stellar/stellar-sdk";
import {
  HalyardClient,
  SimulationError,
  TESTNET_PASSPHRASE,
  toHex,
  transferOp,
  xlm,
  type Chain,
  type DigestSigner,
  type HalyardContracts,
} from "../src/index.ts";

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

test("REVIEW M-01: the owner key signs whatever invocation the RPC's recording simulation returns", async () => {
  // The panel asks to pay `legit` 1 stroop; the RPC answers with an auth entry for a drain to `attacker`.
  const drain = unsignedEntry(transferOp(contracts.token, contracts.account, attacker, xlm(1_000_000)), 77n);
  const chain = fakeChain({ auth: () => [drain] });
  const client = new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey());
  const owner = recordingSigner();
  const op = (auth?: xdr.SorobanAuthorizationEntry[]) => transferOp(contracts.token, contracts.account, legit, 1n, auth);

  const { entry } = await (client as unknown as {
    recordAndSign(p: string, op: unknown, a: unknown): Promise<{ entry: xdr.SorobanAuthorizationEntry }>;
  }).recordAndSign(payer.publicKey(), op, client.ownerAuth(owner));

  // The owner signed once, and the signed entry authorizes the drain, not the payment that was asked for.
  assert.equal(owner.digests.length, 1);
  const fn = entry.rootInvocation.function;
  assert.equal(fn.type, "sorobanAuthorizedFunctionTypeContractFn");
  const args = (fn as unknown as { contractFn: xdr.InvokeContractArgs }).contractFn.args;
  assert.equal(Address.fromScVal(args[1]).toString(), attacker);
  const cred = entry.credentials;
  assert.equal(cred.type, "sorobanCredentialsAddress");
  const addr = (cred as unknown as { address: xdr.SorobanAddressCredentials }).address;
  assert.equal(addr.signature.type, "scvMap");
  // Valid for 100 ledgers after the ledger the RPC claims is the latest.
  assert.equal(addr.signatureExpirationLedger, 1100);
  assert.equal(toHex(entry.rootInvocation.toXDR()), toHex(drain.rootInvocation.toXDR()));
});

test("REVIEW L-01: submitForced sends the signed transfer even when the enforcing simulation accepts it", async () => {
  const sent: unknown[] = [];
  const chain = fakeChain({ auth: (op) => [unsignedEntry(op as xdr.Operation, 5n)], enforceOk: true, sent });
  const client = new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey());
  const probe = new SorobanDataBuilder().build();
  const r = await client.agentTransferForced(recordingSigner(), payer, 1, legit, xlm(5), probe);
  assert.equal(r.simulationPassed, true);
  assert.equal(sent.length, 1, "an accepted transfer was submitted by the 'expected to be rejected' path");
  assert.equal(r.outcome.status, "SUCCESS");
});

test("REVIEW L-03: rules() stops at id 64, so an active rule with a higher id is not listed", async () => {
  const rule = (id: number) =>
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("context_type"), val: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Default")]) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("id"), val: xdr.ScVal.scvU32(id) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("name"), val: xdr.ScVal.scvString(id === 0 ? "owner" : "agent") }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("policies"), val: xdr.ScVal.scvVec([]) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signers"), val: xdr.ScVal.scvVec([]) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("valid_until"), val: xdr.ScVal.scvVoid() }),
    ]);
  // Owner rule 0 plus one agent rule 70 (ids 1..69 were added and removed earlier).
  const chain = {
    view: async (_s: string, _c: string, fn: string, args: xdr.ScVal[] = []) => {
      if (fn === "get_context_rules_count") return xdr.ScVal.scvU32(2);
      const id = Number((args[0] as unknown as { u32: number }).u32);
      if (id === 0 || id === 70) return rule(id);
      throw new SimulationError("HostError: Error(Contract, #3002)");
    },
  };
  const client = new HalyardClient(chain as unknown as Chain, contracts, payer.publicKey());
  const rules = await client.rules();
  assert.deepEqual(rules.map((r) => r.id), [0], "rule 70 is active but missing");
});

test("REVIEW L-04: xlm() turns '-0.5' into +0.5 XLM and accepts hex / binary integer parts", () => {
  assert.equal(xlm("-0.5"), 5_000_000n);
  assert.equal(xlm("-1.5"), -5_000_000n);
  assert.equal(xlm("0x10"), 160_000_000n);
  assert.equal(xlm("0b11"), 30_000_000n);
  assert.equal(xlm(""), 0n);
});
