// Transaction plumbing: build, simulate, sign with a G-account fee payer, send, and
// read the outcome (hash, ledger, fee, result codes, contract error codes from the
// on-chain diagnostic events).
import {
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import { toBase64 } from "./bytes.ts";
import type { NetworkConfig } from "./network.ts";

/** A contract error seen in the diagnostic events: `Error(Contract, #code)` raised by `contract`. */
export interface ContractError {
  readonly contract: string | null;
  readonly code: number;
}

/** The text of anything thrown. The Stellar SDK throws the RPC's JSON-RPC error as a plain object, not as an Error. */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e !== "object" || e === null) return String(e);
  const { code, message } = e as { code?: unknown; message?: unknown };
  return `RPC error${typeof code === "number" ? ` ${code}` : ""}: ${typeof message === "string" ? message : "no message"}`;
}

export type TxStatus = "SUCCESS" | "FAILED" | "REJECTED_BY_RPC" | "NOT_FOUND";

export interface TxOutcome {
  readonly hash: string;
  readonly status: TxStatus;
  readonly ledger: number | null;
  /** Ledger close time, ISO 8601. */
  readonly closedAt: string | null;
  readonly feeCharged: bigint;
  /** Transaction result code, e.g. `txSuccess`, `txFailed`. */
  readonly txResult: string;
  /** Operation result of the first operation, e.g. `invokeHostFunctionTrapped`. */
  readonly opResult: string | null;
  readonly returnValue: xdr.ScVal | null;
  /** Every `Error(Contract, #n)` in the diagnostic events, in order, deduplicated. */
  readonly contractErrors: ContractError[];
  /** Non-contract host errors, e.g. `sceAuth/scecInvalidAction`. */
  readonly hostErrors: string[];
  /** core_metrics and fee split from the transaction meta. */
  readonly metrics: Record<string, string>;
  readonly envelopeBytes: number;
}

export type SimSuccess = rpc.Api.SimulateTransactionSuccessResponse;

const keyId = (v: { toXDR(): Uint8Array }) => toBase64(v.toXDR());

function scErrorString(err: xdr.ScError): string {
  if (err.type === "sceContract") return `Contract#${err.contractCode}`;
  return `${err.type}/${err.code.name}`;
}

/** Reads contract and host errors from diagnostic events. */
export function errorsFromEvents(events: readonly xdr.DiagnosticEvent[] | undefined): {
  contractErrors: ContractError[];
  hostErrors: string[];
} {
  const contractErrors: ContractError[] = [];
  const hostErrors: string[] = [];
  const seen = new Set<string>();
  for (const d of events ?? []) {
    const body = d.event.body;
    if (body.type !== "v0") continue;
    const contract = d.event.contractId ? StrKey.encodeContract(d.event.contractId.value) : null;
    const vals = [...body.v0.topics, body.v0.data];
    for (const v of vals) {
      const items = v.type === "scvVec" && v.vec ? [...v.vec] : [v];
      for (const t of items) {
        if (t.type !== "scvError") continue;
        if (t.error.type === "sceContract") {
          const key = `${contract}:${t.error.contractCode}`;
          if (!seen.has(key)) {
            seen.add(key);
            contractErrors.push({ contract, code: t.error.contractCode });
          }
        } else {
          const s = scErrorString(t.error);
          if (!hostErrors.includes(s)) hostErrors.push(s);
        }
      }
    }
  }
  return { contractErrors, hostErrors };
}

function metricsOf(got: rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of got.diagnosticEventsXdr ?? []) {
    const body = d.event.body;
    if (body.type !== "v0") continue;
    const t = body.v0.topics;
    if (t.length >= 2 && t[0].type === "scvSymbol" && String(t[0].sym) === "core_metrics" && t[1].type === "scvSymbol") {
      out[String(t[1].sym)] = String(scValToNative(body.v0.data));
    }
  }
  const meta = got.resultMetaXdr;
  if (meta.type === "v4") {
    const ext = meta.v4.sorobanMeta?.ext;
    if (ext && ext.type === "v1") {
      out.nonRefundableResourceFeeCharged = ext.v1.totalNonRefundableResourceFeeCharged.toString();
      out.refundableResourceFeeCharged = ext.v1.totalRefundableResourceFeeCharged.toString();
      out.rentFeeCharged = ext.v1.rentFeeCharged.toString();
    }
  }
  return out;
}

function opResultOf(result: xdr.TransactionResult): string | null {
  const r = result.result;
  if (r.type !== "txSuccess" && r.type !== "txFailed") return null;
  const op = r.results[0];
  if (!op) return null;
  if (op.type !== "opInner") return op.type;
  const tr = op.tr;
  if (tr.type === "invokeHostFunction") return tr.invokeHostFunctionResult.type;
  return tr.type;
}

function outcomeOf(
  got: rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse,
  envelopeBytes: number,
): TxOutcome {
  const { contractErrors, hostErrors } = errorsFromEvents(got.diagnosticEventsXdr);
  return {
    hash: got.txHash,
    status: got.status,
    ledger: got.ledger,
    closedAt: new Date(Number(got.createdAt) * 1000).toISOString(),
    feeCharged: BigInt(got.resultXdr.feeCharged.toString()),
    txResult: got.resultXdr.result.type,
    opResult: opResultOf(got.resultXdr),
    returnValue: got.status === "SUCCESS" ? got.returnValue ?? null : null,
    contractErrors,
    hostErrors,
    metrics: metricsOf(got),
    envelopeBytes,
  };
}

/** Union of two Soroban footprints. A key that is read-write in either stays read-write. */
export function unionFootprint(a: xdr.SorobanTransactionData, b: xdr.SorobanTransactionData) {
  const rw = new Map<string, xdr.LedgerKey>();
  const ro = new Map<string, xdr.LedgerKey>();
  for (const k of [...a.resources.footprint.readWrite, ...b.resources.footprint.readWrite]) rw.set(keyId(k), k);
  for (const k of [...a.resources.footprint.readOnly, ...b.resources.footprint.readOnly]) {
    const id = keyId(k);
    if (!rw.has(id)) ro.set(id, k);
  }
  return { readOnly: [...ro.values()], readWrite: [...rw.values()] };
}

export class Chain {
  readonly server: rpc.Server;
  readonly config: NetworkConfig;

  /** How often a sent transaction is looked up, about once a second, before it counts as NOT_FOUND. */
  private readonly pollAttempts: number;

  constructor(config: NetworkConfig, pollAttempts = 60) {
    this.config = config;
    this.pollAttempts = pollAttempts;
    this.server = new rpc.Server(config.rpcUrl);
  }

  async buildTx(source: string, ops: xdr.Operation[], fee: string = BASE_FEE, timeoutSeconds = 180): Promise<Transaction> {
    const acct = await this.server.getAccount(source);
    const b = new TransactionBuilder(acct, { fee, networkPassphrase: this.config.passphrase });
    for (const op of ops) b.addOperation(op);
    return b.setTimeout(timeoutSeconds).build();
  }

  /** Simulates and throws with the RPC error text unless it succeeds. */
  async simulate(tx: Transaction, authMode?: rpc.Api.SimulationAuthMode): Promise<SimSuccess> {
    const sim = await this.server.simulateTransaction(tx, undefined, authMode);
    if (!rpc.Api.isSimulationSuccess(sim)) {
      const err = sim as { error?: string; events?: xdr.DiagnosticEvent[] };
      throw new SimulationError(err.error ?? "simulation failed", errorsFromEvents(err.events).contractErrors);
    }
    return sim;
  }

  /** Signs with the fee payer, sends, and waits for the ledger. */
  async send(tx: Transaction, payer: Keypair): Promise<TxOutcome> {
    tx.sign(payer);
    return this.submit(tx);
  }

  /** Sends an already signed transaction and waits for the ledger. */
  async submit(tx: Transaction): Promise<TxOutcome> {
    const envelopeBytes = tx.toEnvelope().toXDR().length;
    const sent = await this.server.sendTransaction(tx);
    const hash = sent.hash;
    // TRY_AGAIN_LATER: the RPC did not queue the transaction, so there is nothing to wait for either.
    if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
      return {
        hash, status: "REJECTED_BY_RPC", ledger: null, closedAt: null, feeCharged: 0n,
        txResult: sent.errorResult?.result.type ?? (sent.status === "ERROR" ? "?" : sent.status), opResult: null, returnValue: null,
        contractErrors: [], hostErrors: [], metrics: {}, envelopeBytes,
      };
    }
    const got = await this.server.pollTransaction(hash, { attempts: this.pollAttempts, sleepStrategy: () => 1000 });
    if (got.status !== "SUCCESS" && got.status !== "FAILED") {
      return {
        hash, status: "NOT_FOUND", ledger: null, closedAt: null, feeCharged: 0n, txResult: "?",
        opResult: null, returnValue: null, contractErrors: [], hostErrors: [], metrics: {}, envelopeBytes,
      };
    }
    return outcomeOf(got, envelopeBytes);
  }

  /** For calls that need only the source account's authorization: simulate, assemble, sign, send. */
  async invoke(payer: Keypair, ops: xdr.Operation[]): Promise<TxOutcome> {
    const tx = await this.buildTx(payer.publicKey(), ops);
    if (ops.length === 1 && isSoroban(ops[0])) {
      const sim = await this.simulate(tx);
      return this.send(rpc.assembleTransaction(tx, sim).build(), payer);
    }
    return this.send(tx, payer);
  }

  /** Read-only contract call through simulation. */
  async view(source: string, contract: string, fn: string, args: xdr.ScVal[] = []): Promise<xdr.ScVal> {
    const op = Operation.invokeContractFunction({ contract, function: fn, args });
    const sim = await this.simulate(await this.buildTx(source, [op]));
    if (!sim.result) throw new Error(`${fn}: no return value`);
    return sim.result.retval;
  }

  /** Funds a new testnet account through Friendbot (3 attempts). */
  async friendbot(address: string): Promise<TxOutcome> {
    let last: unknown;
    for (let i = 0; i < 3; i++) {
      try {
        const got = await this.server.fundAddress(address, this.config.friendbotUrl);
        return outcomeOf(got, 0);
      } catch (e) {
        last = e;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    throw new Error(`friendbot failed: ${errorText(last)}`);
  }

  async latestLedger(): Promise<number> {
    return (await this.server.getLatestLedger()).sequence;
  }
}

export class SimulationError extends Error {
  /** Contract errors from the simulation's diagnostic events. */
  readonly contractErrors: ContractError[];

  constructor(message: string, contractErrors: ContractError[] = []) {
    super(message);
    this.contractErrors = contractErrors;
  }

  /** Contract error codes from the diagnostic events and the error text (`Error(Contract, #3221)`), deduplicated. */
  get contractCodes(): number[] {
    const fromText = [...this.message.matchAll(/Error\(Contract, #(\d+)\)/g)].map((m) => Number(m[1]));
    return [...new Set([...this.contractErrors.map((e) => e.code), ...fromText])];
  }
}

function isSoroban(op: xdr.Operation): boolean {
  return op.body.type === "invokeHostFunction";
}

/** SAC `transfer(from, to, amount)`. `to` may be G, M, C or W. */
export function transferOp(token: string, from: string, to: string, amount: bigint, auth?: xdr.SorobanAuthorizationEntry[]) {
  return Operation.invokeContractFunction({
    contract: token,
    function: "transfer",
    args: [Address.fromString(from).toScVal(), Address.fromString(to).toScVal(), nativeToScVal(amount, { type: "i128" })],
    auth,
  });
}

/** Builds Soroban data from an explicit footprint and resource figures. */
export function sorobanData(
  footprint: { readOnly: xdr.LedgerKey[]; readWrite: xdr.LedgerKey[] },
  instructions: number,
  diskReadBytes: number,
  writeBytes: number,
  resourceFee: bigint,
): xdr.SorobanTransactionData {
  return new SorobanDataBuilder()
    .setFootprint(footprint.readOnly, footprint.readWrite)
    .setResources(instructions, diskReadBytes, writeBytes)
    .setResourceFee(resourceFee)
    .build();
}
