// Extends the time to live (TTL) of the ledger entries that every Halyard vault and the landing page depend on,
// on Stellar testnet only:
//   - the shared reference contracts (ML-DSA-65 verifier, Ed25519 verifier, spending limit policy, allowlist
//     policy): contract instance and wasm code;
//   - the shared max-payment policy (config/testnet.json `maxPayment`, if present): instance and wasm code;
//   - the account wasm (the code of every vault the panel creates);
//   - the showcase vault: its instance, its persistent storage (context rules, signers, policies), the policies'
//     entries for it and its XLM balance entry in the native asset contract.
//
//   npm run ttl:extend -- --dry-run      # read only: lists the entries and how long each one still lives
//   npm run ttl:extend                   # extends every entry that lives less than 60 days to 60 days
//   npm run ttl:extend -- --days 90      # another target (1 to 180 days)
//
// Which showcase entries exist is read from the footprints of the showcase vault's own transactions on Horizon
// (newest docs/proof/showcase-<date>.json), so no storage key layout is guessed. Temporary entries (auth nonces)
// are skipped: they are not meant to live long.
//
// Keys: none are read. The fee payer is a new random testnet account funded by Friendbot, kept in memory only and
// never written or printed. Anyone may extend any entry's TTL: this changes nothing else on the ledger.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Address, Asset, BASE_FEE, Keypair, Operation, SorobanDataBuilder, StrKey, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { Chain, testnetConfig } from "../packages/client/src/index.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SECONDS_PER_LEDGER = 5;
const LEDGERS_PER_DAY = (24 * 3600) / SECONDS_PER_LEDGER; // 17280
const MAX_DAYS = 180;
const BATCH = 25;
const MAX_TX_FEE = 4_294_967_295n; // a transaction fee is a u32 in stroops

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const daysArg = args.indexOf("--days");
const days = daysArg >= 0 ? Number(args[daysArg + 1]) : 60;
if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new Error(`--days must be a whole number from 1 to ${MAX_DAYS}`);
const target = days * LEDGERS_PER_DAY;

const cfg = testnetConfig();
const chain = new Chain(cfg);
const log = (...a: unknown[]) => console.log("[ttl]", ...a);

interface Testnet {
  network: { passphrase: string };
  reference: { mldsaVerifier: string; ed25519Verifier: string; spendingLimitPolicy: string; allowlistPolicy: string; accountWasmHash: string };
  showcase: { vault: string; proof: string };
  maxPayment?: { policy: string; wasmHash: string };
}
const testnet = JSON.parse(readFileSync(`${ROOT}config/testnet.json`, "utf8")) as Testnet;
if (testnet.network.passphrase !== cfg.passphrase) throw new Error("config/testnet.json is not for testnet");
const ref = testnet.reference;
const vault = testnet.showcase.vault;
const maxPaymentPolicy = testnet.maxPayment?.policy ?? null;
const sac = Asset.native().contractId(cfg.passphrase);

const NAMES: Record<string, string> = {
  [ref.mldsaVerifier]: "ML-DSA-65 verifier",
  [ref.ed25519Verifier]: "Ed25519 verifier",
  [ref.spendingLimitPolicy]: "spending limit policy",
  [ref.allowlistPolicy]: "allowlist policy",
  ...(maxPaymentPolicy ? { [maxPaymentPolicy]: "max-payment policy" } : {}),
  [vault]: "showcase vault",
  [sac]: "native XLM asset contract",
};

interface Entry {
  readonly key: xdr.LedgerKey;
  readonly label: string;
}

const id = (k: xdr.LedgerKey) => k.toXDR("base64");

function instanceKey(contract: string): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

function codeKey(hashHex: string): xdr.LedgerKey {
  return xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: new xdr.Hash(hashHex) }));
}

function contractOf(k: xdr.LedgerKey): string | null {
  if (k.type !== "contractData") return null;
  const a = k.contractData.contract;
  return a.type === "scAddressTypeContract" ? StrKey.encodeContract(a.contractId.value) : null;
}

/** A short name for a storage key: the enum variant of the key (first symbol of a vector), or its type. */
function keyName(v: xdr.ScVal): string {
  if (v.type === "scvVec") {
    const first = v.vec?.[0];
    if (first?.type === "scvSymbol") return String(first.sym);
  }
  if (v.type === "scvSymbol") return String(v.sym);
  return v.type;
}

/** True for the native asset contract's balance entry of the showcase vault. */
function isVaultBalance(d: xdr.LedgerKeyContractData): boolean {
  const v = d.key;
  if (v.type !== "scvVec") return false;
  const [name, who] = v.vec ?? [];
  return name?.type === "scvSymbol" && String(name.sym) === "Balance" && who?.type === "scvAddress" &&
    Address.fromScAddress(who.address).toString() === vault;
}

function newestShowcase(): string {
  const f = readdirSync(`${ROOT}docs/proof`).filter((n) => n.startsWith("showcase-") && n.endsWith(".json")).sort().at(-1);
  if (!f) throw new Error("no docs/proof/showcase-<date>.json");
  return `${ROOT}docs/proof/${f}`;
}

/** The Soroban footprint of a transaction, read from its envelope on Horizon. */
async function footprintOf(hash: string): Promise<xdr.LedgerKey[]> {
  const res = await fetch(`${cfg.horizonUrl}/transactions/${hash}`);
  if (!res.ok) throw new Error(`Horizon ${res.status} for ${hash}`);
  const { envelope_xdr } = (await res.json()) as { envelope_xdr: string };
  const env = xdr.TransactionEnvelope.fromXDR(envelope_xdr, "base64");
  if (env.type !== "envelopeTypeTx") return [];
  const ext = env.v1.tx.ext;
  if (ext.type !== "sorobanData") return [];
  const fp = ext.sorobanData.resources.footprint;
  return [...fp.readOnly, ...fp.readWrite];
}

async function collect(): Promise<Entry[]> {
  const out = new Map<string, Entry>();
  const add = (key: xdr.LedgerKey, label: string) => {
    if (!out.has(id(key))) out.set(id(key), { key, label });
  };
  const shared = [ref.mldsaVerifier, ref.ed25519Verifier, ref.spendingLimitPolicy, ref.allowlistPolicy, ...(maxPaymentPolicy ? [maxPaymentPolicy] : [])];
  const contracts = [...shared, vault];
  for (const c of contracts) add(instanceKey(c), `${NAMES[c]}: instance`);

  // Code: the wasm hash each instance runs (the vault's must be the shared account wasm).
  const inst = await chain.server.getLedgerEntries(...contracts.map(instanceKey));
  for (const e of inst.entries) {
    const c = contractOf(e.key)!;
    if (e.val.type !== "contractData" || e.val.contractData.val.type !== "scvContractInstance") continue;
    const exe = e.val.contractData.val.instance.executable;
    if (exe.type !== "contractExecutableWasm") continue;
    const hash = Buffer.from(exe.wasmHash.value).toString("hex");
    if (c === vault && hash !== ref.accountWasmHash) throw new Error(`showcase vault runs ${hash}, not the account wasm ${ref.accountWasmHash}`);
    if (c === maxPaymentPolicy && hash !== testnet.maxPayment?.wasmHash) throw new Error(`max-payment policy runs ${hash}, not ${testnet.maxPayment?.wasmHash}`);
    add(codeKey(hash), c === vault ? "account wasm (code of every vault)" : `${NAMES[c]}: wasm code`);
  }
  add(codeKey(ref.accountWasmHash), "account wasm (code of every vault)");

  // Showcase storage: every persistent entry its own transactions touched.
  const record = JSON.parse(readFileSync(newestShowcase(), "utf8")) as { steps: { txHash?: string }[] };
  for (const step of record.steps) {
    if (!step.txHash) continue;
    for (const k of await footprintOf(step.txHash)) {
      if (k.type !== "contractData") continue; // code keys are added above from the instances
      const c = contractOf(k);
      if (!c || !(c in NAMES)) continue;
      const d = k.contractData;
      if (d.durability.name !== "persistent") continue;
      if (c === sac) {
        if (d.key.type === "scvLedgerKeyContractInstance") add(k, `${NAMES[c]}: instance`);
        else if (isVaultBalance(d)) add(k, "showcase vault: XLM balance entry");
        continue;
      }
      if (d.key.type === "scvLedgerKeyContractInstance") continue; // added above
      add(k, `${NAMES[c]}: storage ${keyName(d.key)}`);
    }
  }
  return [...out.values()];
}

interface Live {
  readonly entry: Entry;
  readonly liveUntil: number | null;
}

async function readTtl(entries: Entry[]): Promise<{ ledger: number; rows: Live[] }> {
  const ttl = new Map<string, number>();
  let ledger = 0;
  for (let i = 0; i < entries.length; i += BATCH) {
    const res = await chain.server.getLedgerEntries(...entries.slice(i, i + BATCH).map((e) => e.key));
    ledger = res.latestLedger;
    for (const e of res.entries) if (e.liveUntilLedgerSeq !== undefined) ttl.set(id(e.key), e.liveUntilLedgerSeq);
  }
  return { ledger, rows: entries.map((entry) => ({ entry, liveUntil: ttl.get(id(entry.key)) ?? null })) };
}

function print(ledger: number, rows: Live[]) {
  log(`ledger ${ledger}; ${rows.length} entries (days at ${SECONDS_PER_LEDGER} s per ledger)`);
  for (const r of rows) {
    const left = r.liveUntil === null ? "MISSING (archived or gone)" : `${((r.liveUntil - ledger) / LEDGERS_PER_DAY).toFixed(1)} days (until ledger ${r.liveUntil})`;
    console.log(`  ${r.entry.label.padEnd(52)} ${left}`);
  }
}

async function extend(keys: xdr.LedgerKey[], payer: Keypair): Promise<void> {
  const acct = await chain.server.getAccount(payer.publicKey());
  const data = new SorobanDataBuilder().setReadOnly(keys).build();
  const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: cfg.passphrase })
    .addOperation(Operation.extendFootprintTtl({ extendTo: target }))
    .setSorobanData(data)
    .setTimeout(180)
    .build();
  const sim = await chain.simulate(tx);
  // Rent grows with size and time: a batch whose fee does not fit one transaction (u32 stroops) is split in two.
  if (BigInt(sim.minResourceFee) + BigInt(BASE_FEE) > MAX_TX_FEE) {
    if (keys.length === 1) throw new Error("one entry costs more than one transaction can pay: use fewer --days");
    const half = Math.ceil(keys.length / 2);
    await extend(keys.slice(0, half), payer);
    await extend(keys.slice(half), payer);
    return;
  }
  const ready = rpc.assembleTransaction(tx, sim).build();
  const o = await chain.send(ready, payer);
  log(`${o.status} ${o.hash} · ${keys.length} entries · fee ${(Number(o.feeCharged) / 1e7).toFixed(4)} XLM`);
  if (o.status !== "SUCCESS") throw new Error(`extend failed: ${o.txResult}`);
}

const entries = await collect();
const before = await readTtl(entries);
print(before.ledger, before.rows);

const missing = before.rows.filter((r) => r.liveUntil === null);
if (missing.length) log(`${missing.length} entries are missing: they need a restore (RestoreFootprint), not an extension. Not done here.`);
const due = before.rows.filter((r) => r.liveUntil !== null && r.liveUntil - before.ledger < target);
log(`target ${days} days (${target} ledgers): ${due.length} entries live shorter and would be extended`);

if (dryRun || due.length === 0) {
  log(dryRun ? "dry run: nothing sent" : "nothing to do");
} else {
  const payer = Keypair.random();
  log(`fee payer: new testnet account ${payer.publicKey()} (Friendbot)`);
  await chain.friendbot(payer.publicKey());
  for (let i = 0; i < due.length; i += BATCH) await extend(due.slice(i, i + BATCH).map((r) => r.entry.key), payer);
  const after = await readTtl(entries);
  print(after.ledger, after.rows);
}
