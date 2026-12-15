// Live testnet reads for the landing page with plain fetch: no Stellar SDK in this chunk.
// - RPC getLatestLedger: ledger sequence and protocol.
// - RPC getLedgerEntries: the vault's native XLM balance, read from the Stellar Asset Contract's
//   Balance(address) entry. The LedgerKey and the entry are encoded / decoded by hand (XDR, RFC 4506);
//   app/src/lib/live.test.ts checks both against the Stellar SDK.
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
const SC_ADDRESS_CONTRACT = 1;
const SCV = { BOOL: 0, I128: 10, SYMBOL: 15, VEC: 16, MAP: 17, ADDRESS: 18 } as const;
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
