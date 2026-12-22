// Token choice of an agent rule (XLM or Circle's testnet USDC), the trustline check and the DEX quote. Offline: a fake
// Chain stands in for the RPC. Run with `node --test packages/client/test/tokens.test.ts`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Address, Asset, Keypair, MuxedAccount, Account, StrKey, xdr } from "@stellar/stellar-sdk";
import {
  HalyardClient,
  RecipientCannotReceiveError,
  TESTNET_PASSPHRASE,
  USDC_TESTNET_ISSUER,
  USDC_TESTNET_SAC,
  agentPolicyMap,
  assertCanReceive,
  tokenInfo,
  type Chain,
  type DigestSigner,
  type HalyardContracts,
} from "../src/index.ts";
import { NoUsdcOfferError, cheapestQuote } from "../../../scripts/usdc-dex.ts";

const cid = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const XLM = tokenInfo("XLM", TESTNET_PASSPHRASE);
const USDC = tokenInfo("USDC", TESTNET_PASSPHRASE);
const contracts: HalyardContracts = {
  mldsaVerifier: cid(1),
  ed25519Verifier: cid(2),
  spendingLimitPolicy: cid(3),
  allowlistPolicy: cid(4),
  account: cid(5),
  token: XLM.contract,
};
// A fixed test key, never funded anywhere.
const G = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 21)).publicKey();

/** A fake Chain with one trustline (or none); counts the calls after the check. */
function chainWith(line: { balance: bigint; limit: bigint; flags: number } | null) {
  const seen = { asked: 0, simulated: 0 };
  const chain = {
    config: { passphrase: TESTNET_PASSPHRASE },
    server: {
      getLedgerEntries: async () => {
        seen.asked++;
        return { entries: line ? [{ val: { type: "trustline", trustLine: line } }] : [] };
      },
    },
    buildTx: async () => {
      seen.simulated++;
      throw new Error("went on to the transaction");
    },
  };
  return { chain: chain as unknown as Chain, seen };
}
const neverSign: DigestSigner = { keyData: new Uint8Array(32), sign: () => assert.fail("signed") };

test("USDC is Circle's testnet asset, and only on testnet", () => {
  assert.equal(USDC.asset.getIssuer(), USDC_TESTNET_ISSUER);
  assert.equal(USDC.contract, USDC_TESTNET_SAC);
  assert.throws(() => tokenInfo("USDC", "Public Global Stellar Network ; September 2015"), /testnet only/);
});

test("amounts: whole numbers of the smallest unit, never through a float", () => {
  assert.equal(USDC.parse("0.1") + USDC.parse("0.2"), USDC.parse("0.3"));
  assert.equal(USDC.parse("2.0000001"), 20_000_001n);
  assert.equal(USDC.format(20_000_001n), "2.0000001");
  for (const bad of ["0.00000001", "-1", "1e3", "0", ""]) assert.throws(() => USDC.parse(bad), /USDC/, bad);
  assert.throws(() => USDC.parse(1.5), RangeError);
});

test("an agent rule uses XLM unless a token is given; the token goes into the rule and the allowlist", async () => {
  const p = { limit: 1n, periodLedgers: 120, recipients: [G] };
  assert.equal(agentPolicyMap(contracts, p).toXDR("base64"), agentPolicyMap(contracts, { ...p, token: XLM.contract }).toXDR("base64"));
  const usdcMap = agentPolicyMap(contracts, { ...p, token: USDC.contract }).toXDR("base64");
  assert.equal(usdcMap, agentPolicyMap({ ...contracts, token: USDC.contract }, p).toXDR("base64"));

  const contextOf = async (token?: string) => {
    let context: xdr.ScVal | null = null;
    const chain = {
      buildTx: async (_s: string, ops: xdr.Operation[]) => {
        const hf = (ops[0].body as unknown as { invokeHostFunctionOp: { hostFunction: { invokeContract: xdr.InvokeContractArgs } } }).invokeHostFunctionOp;
        context = hf.hostFunction.invokeContract.args[0];
        throw new Error("built");
      },
    };
    const client = new HalyardClient(chain as unknown as Chain, contracts, G);
    const rule = { ...p, agentPublicKey: new Uint8Array(32), ...(token ? { token } : {}) };
    await assert.rejects(client.addAgentRule(neverSign, Keypair.random(), rule), /built/);
    return context!.toXDR("base64");
  };
  const callContract = (c: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("CallContract"), Address.fromString(c).toScVal()]).toXDR("base64");
  assert.equal(await contextOf(), callContract(XLM.contract));
  assert.equal(await contextOf(USDC.contract), callContract(USDC.contract));
});

test("a USDC payment to a G or M address without a trustline stops before anything is signed", async () => {
  const muxed = new MuxedAccount(new Account(G, "0"), "7").accountId();
  for (const to of [G, muxed]) {
    const { chain, seen } = chainWith(null);
    const client = new HalyardClient(chain, contracts, G);
    await assert.rejects(client.agentTransfer(neverSign, Keypair.random(), 1, to, 1n, USDC.contract), (e: Error) => {
      assert.ok(e instanceof RecipientCannotReceiveError);
      assert.match(e.message, /nothing was sent: .* has no USDC trustline/);
      return true;
    });
    await assert.rejects(client.ownerTransfer(neverSign, Keypair.random(), to, 1n, USDC.contract), RecipientCannotReceiveError);
    assert.deepEqual(seen, { asked: 2, simulated: 0 });
  }
});

test("trustline check: authorized with room passes; unauthorized or full does not", async () => {
  const check = (line: Parameters<typeof chainWith>[0], amount = 10n) => assertCanReceive(chainWith(line).chain, USDC.asset, G, amount);
  await check({ balance: 90n, limit: 100n, flags: 1 });
  await assert.rejects(check({ balance: 91n, limit: 100n, flags: 1 }), /no room/);
  await assert.rejects(check({ balance: 0n, limit: 100n, flags: 0 }), /not authorized/);
});

test("no trustline is asked for contracts, the issuer or native XLM", async () => {
  const { chain, seen } = chainWith(null);
  await assertCanReceive(chain, USDC.asset, cid(9), 1n);
  await assertCanReceive(chain, USDC.asset, USDC_TESTNET_ISSUER, 1n);
  await assertCanReceive(chain, Asset.native(), G, 1n);
  await assert.rejects(new HalyardClient(chain, contracts, G).agentTransfer(neverSign, Keypair.random(), 1, G, 1n), /went on to the transaction/);
  assert.equal(seen.asked, 0);
});

test("DEX quote: the cheapest path to Circle's USDC; no path, another issuer or too expensive is a clear error", () => {
  const rec = (source_amount: string, issuer = USDC_TESTNET_ISSUER) => ({
    source_asset_type: "native",
    source_amount,
    destination_asset_code: "USDC",
    destination_asset_issuer: issuer,
    destination_amount: "5.0000000",
    path: [],
  });
  const five = USDC.parse(5);
  const max = XLM.parse(100);
  assert.equal(cheapestQuote([rec("3.0000000"), rec("2.5000000")], five, max).cost, XLM.parse("2.5"));
  assert.equal(cheapestQuote([rec("100.0000000")], five, max).cost, max);
  const fails = (records: ReturnType<typeof rec>[], why: RegExp) =>
    assert.throws(() => cheapestQuote(records, five, max), (e: Error) => {
      assert.ok(e instanceof NoUsdcOfferError);
      assert.match(e.message, why);
      assert.match(e.message, /faucet\.circle\.com/);
      return true;
    });
  fails([], /no path from XLM/);
  fails([rec("1.0000000", G)], /no path from XLM/);
  fails([rec("100.0000001")], /more than the maximum of 100 XLM/);
});
