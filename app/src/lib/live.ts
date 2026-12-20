// Live testnet reads for the landing page with plain fetch: no Stellar SDK in this chunk.
// - RPC getLatestLedger: ledger sequence and protocol.
// - RPC getLedgerEntries: the vault's native XLM balance, read from the Stellar Asset Contract's
//   Balance(address) entry. The LedgerKey and the entry are encoded / decoded by hand (XDR, RFC 4506);
//   app/src/lib/site.test.ts checks every encoding and decoding against the Stellar SDK.
// - RPC getLedgerEntries: the agent rule's spending limit data in the OpenZeppelin spending limit policy
//   (key AccountContext(vault, rule id), persistent), decoded by a small generic ScVal reader.
// - RPC getHealth + getEvents: the native XLM SAC `transfer` events sent from the showcase vault.
// - Horizon /transactions/{hash}: whether a recorded transaction is on the ledger and succeeded.

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16xmodem(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** Decodes a StrKey contract address (C…) to its 32-byte contract ID. */
export function contractIdBytes(strkey: string): Uint8Array {
  if (!/^C[A-Z2-7]{55}$/.test(strkey)) throw new Error("not a contract address");
  const out = new Uint8Array(35);
  let bits = 0;
  let value = 0;
  let i = 0;
  for (const ch of strkey) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out[i++] = (value >>> (bits - 8)) & 0xff;
      bits -= 8;
    }
  }
  if (out[0] !== 2 << 3) throw new Error("not a contract address");
  const body = out.subarray(0, 33);
  const crc = out[33] | (out[34] << 8);
  if (crc16xmodem(body) !== crc) throw new Error("bad StrKey checksum");
  return out.slice(1, 33);
}

function strkey(version: number, body: Uint8Array): string {
  const raw = new Uint8Array(body.length + 3);
  raw[0] = version;
  raw.set(body, 1);
  const crc = crc16xmodem(raw.subarray(0, body.length + 1));
  raw[body.length + 1] = crc & 0xff;
  raw[body.length + 2] = crc >> 8;
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of raw) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

class XdrWriter {
  private parts: number[] = [];
  int(v: number) {
    this.parts.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
    return this;
  }
  fixed(b: Uint8Array) {
    this.parts.push(...b);
    return this;
  }
  string(s: string) {
    const b = new TextEncoder().encode(s);
    this.int(b.length).fixed(b);
    for (let i = b.length; i % 4; i++) this.parts.push(0);
    return this;
  }
  bytes() {
    return Uint8Array.from(this.parts);
  }
}

const LEDGER_ENTRY_CONTRACT_DATA = 6;
const SC_ADDRESS_ACCOUNT = 0;
const SC_ADDRESS_CONTRACT = 1;
const SCV = {
  BOOL: 0, VOID: 1, U32: 3, I32: 4, U64: 5, I64: 6, TIMEPOINT: 7, DURATION: 8, U128: 9, I128: 10,
  BYTES: 13, STRING: 14, SYMBOL: 15, VEC: 16, MAP: 17, ADDRESS: 18,
} as const;
const PERSISTENT = 1;

function contractAddress(w: XdrWriter, id: Uint8Array) {
  w.int(SC_ADDRESS_CONTRACT).fixed(id);
}

/** XDR of LedgerKey::ContractData { contract: token, key: Vec[Symbol("Balance"), Address(holder)], Persistent }. */
export function balanceKeyXdr(token: string, holder: string): Uint8Array {
  const w = new XdrWriter().int(LEDGER_ENTRY_CONTRACT_DATA);
  contractAddress(w, contractIdBytes(token));
  w.int(SCV.VEC).int(1).int(2);
  w.int(SCV.SYMBOL).string("Balance");
  w.int(SCV.ADDRESS);
  contractAddress(w, contractIdBytes(holder));
  w.int(PERSISTENT);
  return w.bytes();
}

/**
 * XDR of LedgerKey::ContractData { contract: policy, key: Vec[Symbol("AccountContext"), Address(account),
 * U32(rule id)], Persistent }: OpenZeppelin's SpendingLimitStorageKey::AccountContext(account, rule id).
 */
export function spendingKeyXdr(policy: string, account: string, ruleId: number): Uint8Array {
  const w = new XdrWriter().int(LEDGER_ENTRY_CONTRACT_DATA);
  contractAddress(w, contractIdBytes(policy));
  w.int(SCV.VEC).int(1).int(3);
  w.int(SCV.SYMBOL).string("AccountContext");
  w.int(SCV.ADDRESS);
  contractAddress(w, contractIdBytes(account));
  w.int(SCV.U32).int(ruleId);
  w.int(PERSISTENT);
  return w.bytes();
}

/** XDR of the ScVal Symbol(name), base64: a topic filter for getEvents. */
export function symbolScValB64(name: string): string {
  return toBase64(new XdrWriter().int(SCV.SYMBOL).string(name).bytes());
}

/** XDR of the ScVal Address(contract), base64. */
export function contractScValB64(id: string): string {
  const w = new XdrWriter().int(SCV.ADDRESS);
  contractAddress(w, contractIdBytes(id));
  return toBase64(w.bytes());
}

export function toBase64(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

class XdrReader {
  private view: DataView;
  private buf: Uint8Array;
  pos = 0;
  constructor(buf: Uint8Array) {
    this.buf = buf;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  int() {
    const v = this.view.getInt32(this.pos);
    this.pos += 4;
    return v;
  }
  u64() {
    const v = this.view.getBigUint64(this.pos);
    this.pos += 8;
    return v;
  }
  i64() {
    const v = this.view.getBigInt64(this.pos);
    this.pos += 8;
    return v;
  }
  u32() {
    const v = this.view.getUint32(this.pos);
    this.pos += 4;
    return v;
  }
  take(n: number) {
    const b = this.buf.slice(this.pos, this.pos + n);
    this.pos += n + ((4 - (n % 4)) % 4);
    return b;
  }
  skip(n: number) {
    this.pos += n;
  }
  string() {
    const len = this.int();
    const s = new TextDecoder().decode(this.buf.subarray(this.pos, this.pos + len));
    this.pos += len + ((4 - (len % 4)) % 4);
    return s;
  }
}

/** A decoded ScVal: numbers for 32-bit ints, bigint for 64/128-bit, StrKey strings for addresses. */
export type ScV = boolean | null | number | bigint | string | Uint8Array | ScV[] | { [key: string]: ScV };

function readAddress(r: XdrReader): string {
  const t = r.int();
  if (t === SC_ADDRESS_ACCOUNT) {
    if (r.int() !== 0) throw new Error("ScAddress: unknown public key type");
    return strkey(6 << 3, r.take(32));
  }
  if (t === SC_ADDRESS_CONTRACT) return strkey(2 << 3, r.take(32));
  throw new Error(`ScAddress: unsupported type ${t}`);
}

/** Reads one ScVal (the subset Halyard's contracts and the SAC use). Maps need symbol or string keys. */
function readScVal(r: XdrReader): ScV {
  const t = r.int();
  switch (t) {
    case SCV.BOOL:
      return r.int() !== 0;
    case SCV.VOID:
      return null;
    case SCV.U32:
      return r.u32();
    case SCV.I32:
      return r.int();
    case SCV.U64:
    case SCV.TIMEPOINT:
    case SCV.DURATION:
      return r.u64();
    case SCV.I64:
      return r.i64();
    case SCV.U128:
      return (r.u64() << 64n) | r.u64();
    case SCV.I128: {
      const hi = r.i64();
      return (hi << 64n) | r.u64();
    }
    case SCV.BYTES:
      return r.take(r.u32());
    case SCV.STRING:
    case SCV.SYMBOL:
      return r.string();
    case SCV.VEC: {
      if (r.int() === 0) return [];
      const n = r.u32();
      return Array.from({ length: n }, () => readScVal(r));
    }
    case SCV.MAP: {
      const out: { [key: string]: ScV } = {};
      if (r.int() === 0) return out;
      const n = r.u32();
      for (let i = 0; i < n; i++) {
        const k = readScVal(r);
        if (typeof k !== "string") throw new Error("ScMap: only symbol or string keys are supported");
        out[k] = readScVal(r);
      }
      return out;
    }
    case SCV.ADDRESS:
      return readAddress(r);
    default:
      throw new Error(`ScVal: unsupported type ${t}`);
  }
}

export function scValFromB64(b64: string): ScV {
  return readScVal(new XdrReader(fromBase64(b64)));
}

/** The value of a LedgerEntryData::ContractData { ext, contract, key, durability, val }, decoded. */
export function contractDataValue(entryB64: string): ScV {
  const r = new XdrReader(fromBase64(entryB64));
  if (r.int() !== LEDGER_ENTRY_CONTRACT_DATA) throw new Error("not a contract data entry");
  r.int(); // ExtensionPoint v0
  readAddress(r); // contract
  readScVal(r); // key
  r.int(); // durability
  return readScVal(r);
}

/**
 * Reads the amount from the LedgerEntryData of a SAC Balance entry:
 * ContractData { ext, contract, key, durability, val: Map{ amount: I128, authorized: Bool, clawback: Bool } }.
 * `keyLength` is the length of the contract + key part, known from the key we asked for.
 */
export function balanceFromEntryXdr(entryB64: string, token: string, holder: string): bigint {
  const r = new XdrReader(fromBase64(entryB64));
  if (r.int() !== LEDGER_ENTRY_CONTRACT_DATA) throw new Error("not a contract data entry");
  r.int(); // ExtensionPoint v0
  const key = balanceKeyXdr(token, holder);
  r.skip(key.length - 8); // contract address + key ScVal (the key's type tag and durability are not in this span)
  r.int(); // durability
  if (r.int() !== SCV.MAP) throw new Error("balance entry: expected a map");
  if (r.int() !== 1) throw new Error("balance entry: empty map");
  const n = r.int();
  let amount: bigint | null = null;
  for (let i = 0; i < n; i++) {
    if (r.int() !== SCV.SYMBOL) throw new Error("balance entry: expected a symbol key");
    const name = r.string();
    const t = r.int();
    if (t === SCV.I128) {
      const hi = r.i64();
      const lo = r.u64();
      if (name === "amount") amount = (hi << 64n) | lo;
    } else if (t === SCV.BOOL) {
      r.int();
    } else {
      throw new Error(`balance entry: unexpected value type ${t}`);
    }
  }
  if (amount === null) throw new Error("balance entry: no amount");
  return amount;
}

async function rpc<T>(url: string, method: string, params?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal,
  });
  if (!res.ok) throw new Error(`RPC ${method}: HTTP ${res.status}`);
  const j = (await res.json()) as { result?: T; error?: { message?: string } };
  if (j.error || !j.result) throw new Error(`RPC ${method}: ${j.error?.message ?? "no result"}`);
  return j.result;
}

export interface Latest {
  readonly sequence: number;
  readonly protocolVersion: number;
}

export function latestLedger(rpcUrl: string, signal?: AbortSignal): Promise<Latest> {
  return rpc<Latest>(rpcUrl, "getLatestLedger", undefined, signal);
}

/** Native XLM held by `holder` (stroops); null if the entry does not exist (never funded, or archived). */
export async function sacBalance(rpcUrl: string, token: string, holder: string, signal?: AbortSignal): Promise<bigint | null> {
  const key = toBase64(balanceKeyXdr(token, holder));
  const r = await rpc<{ entries?: { xdr: string }[] | null }>(rpcUrl, "getLedgerEntries", { keys: [key] }, signal);
  const e = r.entries?.[0];
  return e ? balanceFromEntryXdr(e.xdr, token, holder) : null;
}

export interface SpendingData {
  readonly limit: bigint;
  readonly periodLedgers: number;
  readonly history: readonly { readonly amount: bigint; readonly ledger: number }[];
}

/** OpenZeppelin SpendingLimitData { spending_limit, period_ledgers, spending_history, cached_total_spent }. */
export function spendingFromEntryXdr(entryB64: string): SpendingData {
  const v = contractDataValue(entryB64) as { [k: string]: ScV };
  const hist = v.spending_history as { amount: bigint; ledger_sequence: number }[];
  if (typeof v.spending_limit !== "bigint" || typeof v.period_ledgers !== "number" || !Array.isArray(hist)) {
    throw new Error("spending limit entry: unexpected shape");
  }
  return { limit: v.spending_limit, periodLedgers: v.period_ledgers, history: hist.map((h) => ({ amount: h.amount, ledger: h.ledger_sequence })) };
}

export interface BudgetView {
  readonly limit: bigint;
  readonly periodLedgers: number;
  readonly spent: bigint;
  readonly remaining: bigint;
  readonly atLedger: number;
  /** Ledger at which the oldest spend in the window drops out (and its amount), or null when nothing is spent. */
  readonly nextRelease: { readonly ledger: number; readonly amount: bigint } | null;
}

/** Same rolling window as OZ cleanup_old_entries: spends at or before (ledger - period) no longer count. */
export function budgetAt(d: SpendingData, atLedger: number): BudgetView {
  const cutoff = atLedger - d.periodLedgers;
  const live = d.history.filter((h) => h.ledger > cutoff);
  const spent = live.reduce((a, h) => a + h.amount, 0n);
  return {
    limit: d.limit,
    periodLedgers: d.periodLedgers,
    spent,
    remaining: d.limit - spent,
    atLedger,
    nextRelease: live.length ? { ledger: live[0].ledger + d.periodLedgers, amount: live[0].amount } : null,
  };
}

/** The agent rule's spending data, or null when the policy holds none for it (rule removed or archived). */
export async function spendingData(rpcUrl: string, policy: string, account: string, ruleId: number, signal?: AbortSignal): Promise<SpendingData | null> {
  const key = toBase64(spendingKeyXdr(policy, account, ruleId));
  const r = await rpc<{ entries?: { xdr: string }[] | null }>(rpcUrl, "getLedgerEntries", { keys: [key] }, signal);
  const e = r.entries?.[0];
  return e ? spendingFromEntryXdr(e.xdr) : null;
}

export interface TransferOut {
  readonly to: string;
  readonly amount: bigint;
  readonly tx: string;
  readonly ledger: number;
  readonly closedAt: string;
}

interface RawEvent {
  readonly topic: string[];
  readonly value: string;
  readonly txHash: string;
  readonly ledger: number;
  readonly ledgerClosedAt: string;
  readonly inSuccessfulContractCall?: boolean;
}

/** One SAC transfer event: topics [Symbol transfer, from, to, asset], value i128 or a map with `amount`. */
export function transferFromEvent(e: RawEvent): TransferOut {
  const to = scValFromB64(e.topic[2]);
  const v = scValFromB64(e.value);
  const amount = typeof v === "bigint" ? v : (v as { amount?: ScV } | null)?.amount;
  if (typeof to !== "string" || typeof amount !== "bigint") throw new Error("transfer event: unexpected shape");
  return { to, amount, tx: e.txHash, ledger: e.ledger, closedAt: e.ledgerClosedAt };
}

/** Ledger of a getEvents paging cursor ("<toid>-<event index>"; the ledger is the TOID's top 32 bits). */
export function cursorLedger(cursor: string): number {
  return Number(BigInt(cursor.split("-")[0]) >> 32n);
}

/**
 * Native XLM transfers out of `from`, newest first, from the RPC's event store. The store keeps about a week
 * (getHealth.oldestLedger) and one getEvents call scans a limited range of ledgers (about 10,000 on the public
 * testnet RPC), so the scan starts at `sinceLedger` (clamped to the store, with a 10-minute margin), follows
 * the cursor and stops after `maxPages` calls.
 */
export async function transfersFrom(
  rpcUrl: string,
  token: string,
  from: string,
  sinceLedger: number,
  signal?: AbortSignal,
  maxPages = 8,
): Promise<TransferOut[]> {
  const health = await rpc<{ oldestLedger: number; latestLedger: number }>(rpcUrl, "getHealth", undefined, signal);
  const filters = [{ type: "contract", contractIds: [token], topics: [[symbolScValB64("transfer"), contractScValB64(from), "*", "*"]] }];
  const out: RawEvent[] = [];
  let params: Record<string, unknown> = { startLedger: Math.max(sinceLedger, health.oldestLedger + 120), filters, pagination: { limit: 100 } };
  for (let page = 0; page < maxPages; page++) {
    const r = await rpc<{ events?: RawEvent[] | null; cursor?: string; latestLedger: number }>(rpcUrl, "getEvents", params, signal);
    out.push(...(r.events ?? []));
    if (!r.cursor || cursorLedger(r.cursor) >= r.latestLedger) break;
    params = { filters, pagination: { cursor: r.cursor, limit: 100 } };
  }
  return out
    .filter((e) => e.inSuccessfulContractCall !== false)
    .map(transferFromEvent)
    .sort((a, b) => b.ledger - a.ledger);
}

export interface HorizonTx {
  readonly hash: string;
  readonly successful: boolean;
  readonly ledger: number;
  readonly createdAt: string;
}

export async function horizonTx(horizonUrl: string, hash: string, signal?: AbortSignal): Promise<HorizonTx | null> {
  const res = await fetch(`${horizonUrl}/transactions/${hash}`, { signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Horizon: HTTP ${res.status}`);
  const j = (await res.json()) as { hash: string; successful: boolean; ledger: number; created_at: string };
  return { hash: j.hash, successful: j.successful, ledger: j.ledger, createdAt: j.created_at };
}

/** 9550000000 → "955"; 12345678 → "1.2345678". */
export function stroopsToXlm(v: bigint | string): string {
  const n = typeof v === "string" ? BigInt(v) : v;
  const neg = n < 0n;
  const a = neg ? -n : n;
  const whole = (a / 10_000_000n).toLocaleString("en-US");
  const frac = (a % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

export function shortId(id: string, head = 4, tail = 4): string {
  return id.length <= head + tail + 1 ? id : `${id.slice(0, head)}…${id.slice(-tail)}`;
}
