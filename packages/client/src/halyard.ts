// Client for one Halyard smart account (OpenZeppelin stellar-accounts 0.8.0).
//
// Owner operations are signed with the ML-DSA-65 owner key on rule 0 (Default).
// Agent transfers are signed with the Ed25519 agent key on the agent's rule
// (CallContract(token), spending limit + recipient allowlist, and optionally a per-payment cap).
//
// Flow for every call the account must authorize (same as the day-1 spike):
//   1. simulate in recording mode: the host returns the account's auth entry (nonce, invocation),
//   1b. the entry's invocation must be exactly the call the client built (contract, function, every
//      argument, no sub-invocations); anything else is refused before any key signs (REVIEW M-01),
//   2. authorizeEntry(): the SDK hands us the host's signature_payload; we sign the OZ 0.8.0
//      digest sha256(xdr(AuthDigestPreimage{account, signature_payload, context_rule_ids})),
//   3. simulate again in enforcing mode (runs __check_auth, verifier and policies) and submit.
//
// submitForced() is for calls that are expected to be rejected: it submits the signed
// transaction anyway so the rejection happens, and is recorded, on-chain (see its docs). If the
// enforcing simulation accepts the call, nothing is sent (REVIEW L-01).
import {
  Address,
  BASE_FEE,
  Keypair,
  StrKey,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
  Operation,
} from "@stellar/stellar-sdk";
import { compareBytes, toHex } from "./bytes.ts";
import { authDigest, authDigestPreimage, authPayload, externalSigner } from "./auth.ts";
import type { DigestSigner } from "./signers.ts";
import { Chain, SimulationError, sorobanData, transferOp, unionFootprint, type TxOutcome } from "./tx.ts";
import { assertCanReceive, tokenInfo } from "./tokens.ts";

export const OWNER_RULE_ID = 0;

export interface HalyardContracts {
  /** Starseal ML-DSA verifier (owner signer). */
  readonly mldsaVerifier: string;
  /** OpenZeppelin Ed25519 verifier (agent signer). */
  readonly ed25519Verifier: string;
  /** OpenZeppelin spending limit policy. */
  readonly spendingLimitPolicy: string;
  /** Halyard recipient allowlist policy. */
  readonly allowlistPolicy: string;
  /** Halyard max-payment policy (per-payment cap). Only needed for rules with `maxPerPayment`. */
  readonly maxPaymentPolicy?: string;
  /** The Halyard smart account. */
  readonly account: string;
  /** Default token of agent rules, transfers and balances (the native XLM SAC). */
  readonly token: string;
}

export interface AgentRuleParams {
  /** 32-byte Ed25519 public key of the agent. */
  readonly agentPublicKey: Uint8Array;
  /**
   * Token contract the rule is bound to (a TokenInfo's `contract`). Omitted = HalyardContracts.token (XLM). A rule
   * covers one token, so the budget and the cap are per token: add one rule for each token.
   */
  readonly token?: string;
  /** Budget per window, in the token's smallest unit (stroops for XLM). */
  readonly limit: bigint;
  /** Rolling window length in ledgers (120 ≈ 10 minutes on testnet). */
  readonly periodLedgers: number;
  /** Allowed recipients (G or C addresses, at most 20). */
  readonly recipients: readonly string[];
  /**
   * Optional cap on each single payment, in token units (stroops for XLM), enforced on-chain by the max-payment
   * policy (0 < amount <= cap). Omitted or null = no cap: the rule has only the spending limit and the allowlist.
   */
  readonly maxPerPayment?: bigint | null;
  readonly name?: string;
  /**
   * Optional expiry: the last ledger sequence at which the rule still authorizes (OZ `valid_until`;
   * after it OZ refuses the rule with 3002 UnvalidatedContext). Omitted or null = no expiry.
   */
  readonly validUntil?: number | null;
}

export interface RuleInfo {
  readonly id: number;
  readonly name: string;
  /** "Default" or "CallContract(C...)". */
  readonly context: string;
  /** e.g. "External(C..., <hex key_data>)". */
  readonly signers: string[];
  readonly policies: string[];
  /** Last ledger at which the rule still authorizes, or null if it never expires. */
  readonly validUntil: number | null;
}

/** True if `rule` has expired at ledger `atLedger` (OZ: valid_until < current ledger sequence). */
export function ruleExpired(rule: Pick<RuleInfo, "validUntil">, atLedger: number): boolean {
  return rule.validUntil !== null && rule.validUntil < atLedger;
}

export interface Budget {
  readonly limit: bigint;
  readonly periodLedgers: number;
  /** Spent within the current window as of `atLedger`. */
  readonly spent: bigint;
  readonly remaining: bigint;
  readonly atLedger: number;
  /** Ledger at which the oldest spend in the window drops out, or null if nothing is spent. */
  readonly nextReleaseLedger: number | null;
}

/** Result of a submission that was expected to fail. */
export interface ForcedOutcome {
  readonly outcome: TxOutcome;
  /** Contract error codes from an enforcing-mode simulation of the same signed tx (cross-check only). */
  readonly simulationCodes: number[];
}

/** The RPC's auth entry authorizes something other than the call the client built. Nothing was signed. */
export class AuthEntryMismatchError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`refusing to sign: the auth entry from the RPC does not match the call that was built (${reason})`);
    this.name = "AuthEntryMismatchError";
    this.reason = reason;
  }
}

/** submitForced(): the enforcing simulation accepted a call that was expected to be rejected. Nothing was sent. */
export class NotRejectedError extends Error {
  constructor() {
    super("expected rejection did not happen: the enforcing simulation accepted the call, so it was not sent");
    this.name = "NotRejectedError";
  }
}

type OpFactory = (auth?: xdr.SorobanAuthorizationEntry[]) => xdr.Operation;

interface Authorization {
  readonly signer: DigestSigner;
  readonly verifier: string;
  readonly ruleIds: readonly number[];
  /** Compare the local digest with the deployed account's auth_digest view before signing. */
  readonly checkDigestOnChain?: boolean;
}

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const field = (k: string, v: xdr.ScVal) => new xdr.ScMapEntry({ key: sym(k), val: v });
const hex = toHex;
const AUTH_VALIDITY_LEDGERS = 100;
const I128_MAX = (1n << 127n) - 1n;
/** A transaction's fee is a u32: about 429 XLM, inclusion fee included. */
const MAX_RESOURCE_FEE = 0xffff_ffffn - BigInt(BASE_FEE);

/** Amounts are whole numbers of the token's smallest unit: a bigint from 1 to i128::MAX, never a JS number. */
function assertUnits(value: bigint, what: string): void {
  if (typeof value !== "bigint" || value <= 0n || value > I128_MAX) throw new RangeError(`${what} must be a whole number (bigint) of the token's smallest unit, greater than 0`);
}
/** MaxPaymentError::NotInstalled (max-payment policy). */
export const MAX_PAYMENT_NOT_INSTALLED = 101;

/**
 * The `policies` argument of add_context_rule for an agent rule: spending limit, allowlist and, when
 * `p.maxPerPayment` is set, the max-payment policy. Keys sorted the way Soroban maps require. Without
 * `maxPerPayment` the map is exactly the two-policy map of earlier versions.
 */
export function agentPolicyMap(contracts: HalyardContracts, p: Pick<AgentRuleParams, "limit" | "periodLedgers" | "recipients" | "maxPerPayment" | "token">): xdr.ScVal {
  assertUnits(p.limit, "limit");
  const spending = xdr.ScVal.scvMap([
    field("period_ledgers", xdr.ScVal.scvU32(p.periodLedgers)),
    field("spending_limit", nativeToScVal(p.limit, { type: "i128" })),
  ]);
  const allowlist = xdr.ScVal.scvMap([
    field("recipients", xdr.ScVal.scvVec(p.recipients.map((r) => Address.fromString(r).toScVal()))),
    field("token", Address.fromString(p.token ?? contracts.token).toScVal()),
  ]);
  const entries: [string, xdr.ScVal][] = [
    [contracts.spendingLimitPolicy, spending],
    [contracts.allowlistPolicy, allowlist],
  ];
  const max = p.maxPerPayment ?? null;
  if (max !== null) {
    assertUnits(max, "maxPerPayment");
    if (!contracts.maxPaymentPolicy) throw new Error("maxPerPayment needs the max-payment policy contract (HalyardContracts.maxPaymentPolicy)");
    entries.push([contracts.maxPaymentPolicy, xdr.ScVal.scvMap([field("max_payment", nativeToScVal(max, { type: "i128" }))])]);
  }
  entries.sort(([a], [b]) => compareBytes(StrKey.decodeContract(a), StrKey.decodeContract(b)));
  return xdr.ScVal.scvMap(entries.map(([k, v]) => new xdr.ScMapEntry({ key: Address.fromString(k).toScVal(), val: v })));
}

export class HalyardClient {
  /**
   * @param chain RPC access.
   * @param contracts deployed contract IDs.
   * @param viewSource any funded G account; read-only calls are simulated with it as source.
   */
  readonly chain: Chain;
  readonly contracts: HalyardContracts;
  readonly viewSource: string;

  constructor(chain: Chain, contracts: HalyardContracts, viewSource: string) {
    this.chain = chain;
    this.contracts = contracts;
    this.viewSource = viewSource;
  }

  get account(): string {
    return this.contracts.account;
  }

  // ------------------------------------------------------------ owner (ML-DSA)

  /** Owner installs an agent rule. Returns the tx and the new rule's id. */
  async addAgentRule(owner: DigestSigner, payer: Keypair, p: AgentRuleParams): Promise<{ outcome: TxOutcome; ruleId: number | null }> {
    if (p.agentPublicKey.length !== 32) throw new TypeError("agent public key must be 32 bytes");
    const validUntil = p.validUntil ?? null;
    const policies = agentPolicyMap(this.contracts, p); // validates limit and maxPerPayment before anything is signed
    if (validUntil !== null && (!Number.isInteger(validUntil) || validUntil < 1 || validUntil > 0xffff_ffff)) {
      throw new RangeError("validUntil must be a ledger sequence (u32)");
    }
    const args = [
      xdr.ScVal.scvVec([sym("CallContract"), Address.fromString(p.token ?? this.contracts.token).toScVal()]),
      xdr.ScVal.scvString(p.name ?? "agent"),
      validUntil === null ? xdr.ScVal.scvVoid() : xdr.ScVal.scvU32(validUntil),
      xdr.ScVal.scvVec([externalSigner(this.contracts.ed25519Verifier, p.agentPublicKey)]),
      policies,
    ];
    const outcome = await this.submit(payer, this.accountCall("add_context_rule", args), this.ownerAuth(owner));
    let ruleId: number | null = null;
    if (outcome.status === "SUCCESS" && outcome.returnValue) {
      ruleId = Number((scValToNative(outcome.returnValue) as { id: number }).id);
    }
    return { outcome, ruleId };
  }

  /** Owner removes a rule (revokes an agent). OZ uninstalls the rule's policies with it. */
  async removeRule(owner: DigestSigner, payer: Keypair, ruleId: number): Promise<TxOutcome> {
    return this.submit(payer, this.accountCall("remove_context_rule", [xdr.ScVal.scvU32(ruleId)]), this.ownerAuth(owner));
  }

  /** Owner moves tokens out of the account without agent limits. */
  async ownerTransfer(owner: DigestSigner, payer: Keypair, to: string, amount: bigint, token = this.contracts.token): Promise<TxOutcome> {
    await this.checkTransfer(token, to, amount);
    return this.submit(payer, this.agentTransferOp(to, amount, token), this.ownerAuth(owner));
  }

  // ------------------------------------------------------------ agent (Ed25519)

  /**
   * Agent transfer that is expected to pass (enforcing simulation must succeed). Throws RecipientCannotReceiveError,
   * before anything is signed, if a G recipient has no trustline for an issued token such as USDC.
   */
  async agentTransfer(agent: DigestSigner, payer: Keypair, ruleId: number, to: string, amount: bigint, token = this.contracts.token): Promise<TxOutcome> {
    await this.checkTransfer(token, to, amount);
    return this.submit(payer, this.agentTransferOp(to, amount, token), this.agentAuth(agent, ruleId));
  }

  /**
   * Agent transfer that is expected to be rejected by the account. Submitted on-chain anyway;
   * `probe` must come from probeAgentTransfer() on a transfer the rule allows.
   */
  async agentTransferForced(
    agent: DigestSigner,
    payer: Keypair,
    ruleId: number,
    to: string,
    amount: bigint,
    probe: xdr.SorobanTransactionData,
    token = this.contracts.token,
  ): Promise<ForcedOutcome> {
    await this.checkTransfer(token, to, amount);
    return this.submitForced(payer, this.agentTransferOp(to, amount, token), this.agentAuth(agent, ruleId), probe);
  }

  /**
   * Signs and simulates (enforcing) an agent transfer that the rule allows, without sending it.
   * Its footprint and resources cover the account's rule, verifier and policy entries, which
   * a rejected call reads too.
   */
  async probeAgentTransfer(agent: DigestSigner, payerPublicKey: string, ruleId: number, to: string, amount: bigint, token = this.contracts.token): Promise<xdr.SorobanTransactionData> {
    const op = this.agentTransferOp(to, amount, token);
    const { entry } = await this.recordAndSign(payerPublicKey, op, this.agentAuth(agent, ruleId));
    const sim = await this.chain.simulate(await this.chain.buildTx(payerPublicKey, [op([entry])]), "enforce");
    return sim.transactionData.build();
  }

  // ------------------------------------------------------------ reads

  async balance(who: string, token = this.contracts.token): Promise<bigint> {
    const v = await this.chain.view(this.viewSource, token, "balance", [Address.fromString(who).toScVal()]);
    return BigInt(scValToNative(v) as bigint);
  }

  /** Spending limit, spent and remaining budget of an agent rule. */
  async budget(ruleId: number): Promise<Budget> {
    const v = await this.chain.view(this.viewSource, this.contracts.spendingLimitPolicy, "get_spending_limit_data", [
      xdr.ScVal.scvU32(ruleId),
      Address.fromString(this.account).toScVal(),
    ]);
    const d = scValToNative(v) as {
      spending_limit: bigint;
      period_ledgers: number;
      spending_history: { amount: bigint; ledger_sequence: number }[];
    };
    const atLedger = await this.chain.latestLedger();
    // Same cutoff as OZ cleanup_old_entries: entries at or before (ledger - period) are dropped.
    const cutoff = atLedger - d.period_ledgers;
    const live = d.spending_history.filter((s) => s.ledger_sequence > cutoff);
    const spent = live.reduce((a, s) => a + BigInt(s.amount), 0n);
    const limit = BigInt(d.spending_limit);
    return {
      limit,
      periodLedgers: d.period_ledgers,
      spent,
      remaining: limit - spent,
      atLedger,
      nextReleaseLedger: live.length ? live[0].ledger_sequence + d.period_ledgers : null,
    };
  }

  /**
   * Per-payment cap of a rule (max-payment policy), or null if the rule has none (or no max-payment
   * policy is configured).
   */
  async maxPayment(ruleId: number): Promise<bigint | null> {
    if (!this.contracts.maxPaymentPolicy) return null;
    try {
      const v = await this.chain.view(this.viewSource, this.contracts.maxPaymentPolicy, "get_max_payment", [
        xdr.ScVal.scvU32(ruleId),
        Address.fromString(this.account).toScVal(),
      ]);
      return BigInt(scValToNative(v) as bigint);
    } catch (e) {
      if (e instanceof SimulationError && e.contractCodes.includes(MAX_PAYMENT_NOT_INSTALLED)) return null;
      throw e;
    }
  }

  /** Recipients stored by the allowlist policy for a rule. */
  async allowlist(ruleId: number): Promise<{ token: string; recipients: string[] }> {
    const v = await this.chain.view(this.viewSource, this.contracts.allowlistPolicy, "get_allowlist", [
      xdr.ScVal.scvU32(ruleId),
      Address.fromString(this.account).toScVal(),
    ]);
    return scValToNative(v) as { token: string; recipients: string[] };
  }

  /**
   * All active context rules, sorted by id. Ids only grow and removed ids are never reused, so the
   * scan reads ids in pages until it has found get_context_rules_count() rules. A page asks for
   * as many ids as rules are still missing, or as many as were found removed so far (at most 16
   * in parallel), so a vault with few removed rules costs few calls. Throws if `maxId` ids were
   * read and rules are still missing, rather than return an incomplete list.
   */
  async rules(maxId = 100_000): Promise<RuleInfo[]> {
    const count = Number(scValToNative(await this.chain.view(this.viewSource, this.account, "get_context_rules_count")));
    const out: RuleInfo[] = [];
    let next = 0;
    let removed = 0;
    while (out.length < count) {
      if (next >= maxId) throw new Error(`found ${out.length} of ${count} rules in ids 0..${maxId - 1}`);
      const size = Math.min(16, Math.max(count - out.length, removed), maxId - next);
      const ids = Array.from({ length: size }, (_, i) => next + i);
      next += size;
      const page = await Promise.all(ids.map((id) => this.rule(id)));
      for (const r of page) {
        if (r) out.push(r);
        else removed++;
      }
    }
    return out.sort((a, b) => a.id - b.id);
  }

  /** One context rule, or null if the id was removed (or never used). */
  async rule(id: number): Promise<RuleInfo | null> {
    try {
      return describeRule(await this.chain.view(this.viewSource, this.account, "get_context_rule", [xdr.ScVal.scvU32(id)]));
    } catch (e) {
      if (e instanceof SimulationError) return null; // ContextRuleNotFound
      throw e;
    }
  }

  // ------------------------------------------------------------ internals

  ownerAuth(owner: DigestSigner): Authorization {
    return { signer: owner, verifier: this.contracts.mldsaVerifier, ruleIds: [OWNER_RULE_ID], checkDigestOnChain: true };
  }

  agentAuth(agent: DigestSigner, ruleId: number): Authorization {
    return { signer: agent, verifier: this.contracts.ed25519Verifier, ruleIds: [ruleId] };
  }

  agentTransferOp(to: string, amount: bigint, token = this.contracts.token): OpFactory {
    return (auth) => transferOp(token, this.account, to, amount, auth);
  }

  /** Before signing: the amount is a whole number and, for a known issued token, the recipient can receive it. */
  private async checkTransfer(token: string, to: string, amount: bigint): Promise<void> {
    assertUnits(amount, "amount");
    const usdc = tokenInfo("USDC", this.chain.config.passphrase);
    if (token === usdc.contract) await assertCanReceive(this.chain, usdc.asset, to, amount);
  }

  private accountCall(fn: string, args: xdr.ScVal[]): OpFactory {
    return (auth) => Operation.invokeContractFunction({ contract: this.account, function: fn, args, auth });
  }

  /**
   * Recording simulation, then signs the account's single auth entry, but only if that entry's
   * invocation is exactly the call built here (see expectedInvocation / invocationMismatch).
   */
  private async recordAndSign(payerPublicKey: string, op: OpFactory, a: Authorization) {
    const built = op();
    const tx0 = await this.chain.buildTx(payerPublicKey, [built]);
    const sim0 = await this.chain.simulate(tx0);
    const entries = sim0.result?.auth ?? [];
    if (entries.length !== 1) throw new Error(`expected exactly one auth entry, got ${entries.length}`);
    const unsigned = entries[0];
    const c = unsigned.credentials;
    if (c.type !== "sorobanCredentialsAddress" && c.type !== "sorobanCredentialsAddressV2") throw new Error(`unexpected credentials ${c.type}`);
    const addr = c.type === "sorobanCredentialsAddress" ? c.address.address : c.addressV2.address;
    if (Address.fromScAddress(addr).toString() !== this.account) throw new Error("auth entry is not for the Halyard account");
    const mismatch = invocationMismatch(expectedInvocation(built), unsigned.rootInvocation);
    if (mismatch) throw new AuthEntryMismatchError(mismatch);

    const expiration = sim0.latestLedger + AUTH_VALIDITY_LEDGERS;
    const entry = await authorizeEntry(
      unsigned,
      async (_preimage, payload) => {
        const digest = authDigest(this.account, payload, a.ruleIds);
        if (a.checkDigestOnChain) {
          const onchain = await this.chain.view(this.viewSource, this.account, "auth_digest", [authDigestPreimage(this.account, payload, a.ruleIds)]);
          const remote = scValToNative(onchain) as Uint8Array;
          if (hex(remote) !== hex(digest)) throw new Error(`auth digest mismatch: local ${hex(digest)} on-chain ${hex(remote)}`);
        }
        return { signatureScVal: authPayload(a.verifier, a.signer.keyData, a.signer.sign(digest), a.ruleIds) };
      },
      expiration,
      this.chain.config.passphrase,
    );
    return { sim0, entry };
  }

  /** Normal path: the enforcing simulation must succeed, then the tx is sent. */
  private async submit(payer: Keypair, op: OpFactory, a: Authorization): Promise<TxOutcome> {
    const { entry } = await this.recordAndSign(payer.publicKey(), op, a);
    const tx1 = await this.chain.buildTx(payer.publicKey(), [op([entry])]);
    const sim1 = await this.chain.simulate(tx1, "enforce");
    return this.chain.send(rpc.assembleTransaction(tx1, sim1).build(), payer);
  }

  /**
   * Submits a signed call that the account is expected to reject, so the rejection is on-chain.
   *
   * An enforcing simulation of a rejected call returns no footprint, so the transaction is built by hand:
   * - footprint: the recording simulation of this exact call (token balances, the nonce of this
   *   auth entry) united with `probe`, an enforcing simulation of an allowed call (the account's
   *   rules, the verifier, the policies' entries);
   * - resources and resource fee: the two simulations added up, plus 50%.
   * The enforcing simulation of the real call runs first. If it accepts the call, nothing is sent and
   * NotRejectedError is thrown: this path never turns a planned rejection into a real payment.
   */
  private async submitForced(payer: Keypair, op: OpFactory, a: Authorization, probe: xdr.SorobanTransactionData): Promise<ForcedOutcome> {
    const { sim0, entry } = await this.recordAndSign(payer.publicKey(), op, a);
    let simulationCodes: number[] | null = null;
    try {
      await this.chain.simulate(await this.chain.buildTx(payer.publicKey(), [op([entry])]), "enforce");
    } catch (e) {
      if (!(e instanceof SimulationError)) throw e;
      simulationCodes = e.contractCodes;
    }
    if (simulationCodes === null) throw new NotRejectedError();
    const rec = sim0.transactionData.build();
    const r1 = rec.resources;
    const r2 = probe.resources;
    const pad = (n: number) => Math.ceil(n * 1.5);
    const padded = ((BigInt(sim0.minResourceFee) + BigInt(probe.resourceFee.toString())) * 3n) / 2n;
    const resourceFee = padded < MAX_RESOURCE_FEE ? padded : MAX_RESOURCE_FEE;
    const data = sorobanData(
      unionFootprint(rec, probe),
      pad(r1.instructions + r2.instructions),
      pad(r1.diskReadBytes + r2.diskReadBytes),
      pad(r1.writeBytes + r2.writeBytes),
      resourceFee,
    );
    const acct = await this.chain.server.getAccount(payer.publicKey());
    const tx = new TransactionBuilder(acct, {
      fee: BASE_FEE, // build() adds the resource fee of the Soroban data
      networkPassphrase: this.chain.config.passphrase,
    })
      .addOperation(op([entry]))
      .setSorobanData(data)
      .setTimeout(180)
      .build();
    const outcome = await this.chain.send(tx, payer);
    return { outcome, simulationCodes };
  }
}

/**
 * The one invocation the account is asked to authorize for `op`: the contract call itself (contract,
 * function, every argument) with no sub-invocations. Policies called by the account during
 * add_context_rule / __check_auth get the account's auth as their direct invoker, so they add none.
 */
export function expectedInvocation(op: xdr.Operation): xdr.SorobanAuthorizedInvocation {
  const body = op.body;
  if (body.type !== "invokeHostFunction") throw new TypeError("not an invokeHostFunction operation");
  const hf = body.invokeHostFunctionOp.hostFunction;
  if (hf.type !== "hostFunctionTypeInvokeContract") throw new TypeError("not a contract call");
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(hf.invokeContract),
    subInvocations: [],
  });
}

/** null if `got` is byte-for-byte the `expected` invocation; otherwise the first difference found. */
export function invocationMismatch(expected: xdr.SorobanAuthorizedInvocation, got: xdr.SorobanAuthorizedInvocation): string | null {
  if (hex(got.toXDR()) === hex(expected.toXDR())) return null;
  const e = expected.function;
  const g = got.function;
  if (g.type !== "sorobanAuthorizedFunctionTypeContractFn" || e.type !== "sorobanAuthorizedFunctionTypeContractFn") {
    return `function type ${g.type}, expected ${e.type}`;
  }
  const ec = e.contractFn;
  const gc = g.contractFn;
  const addr = (a: xdr.ScAddress) => Address.fromScAddress(a).toString();
  if (addr(gc.contractAddress) !== addr(ec.contractAddress)) return `contract ${addr(gc.contractAddress)}, expected ${addr(ec.contractAddress)}`;
  if (String(gc.functionName) !== String(ec.functionName)) return `function ${String(gc.functionName)}, expected ${String(ec.functionName)}`;
  if (gc.args.length !== ec.args.length) return `${gc.args.length} arguments, expected ${ec.args.length}`;
  for (let i = 0; i < ec.args.length; i++) {
    if (hex(gc.args[i].toXDR()) !== hex(ec.args[i].toXDR())) return `argument ${i} differs`;
  }
  if (got.subInvocations.length !== expected.subInvocations.length) {
    return `${got.subInvocations.length} sub-invocations, expected ${expected.subInvocations.length}`;
  }
  return "sub-invocations differ";
}

function describeRule(v: xdr.ScVal): RuleInfo {
  const r = scValToNative(v) as {
    id: number;
    name: string;
    context_type: unknown[];
    signers: unknown[][];
    policies: string[];
    valid_until: number | null | undefined;
  };
  const ctx = r.context_type;
  const context = ctx[0] === "CallContract" ? `CallContract(${ctx[1]})` : String(ctx[0]);
  const signers = r.signers.map((s) =>
    s[0] === "External" ? `External(${s[1]}, ${toHex(s[2] as Uint8Array)})` : `${s[0]}(${s[1]})`,
  );
  return { id: Number(r.id), name: String(r.name), context, signers, policies: r.policies.map(String), validUntil: r.valid_until ?? null };
}
