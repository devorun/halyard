// Halyard day-1 spike (testnet only).
//
// One native XLM transfer out of an OpenZeppelin smart account, authorized by an
// ML-DSA-65 signature that an external verifier contract checks on-chain, plus a
// negative run with a corrupted signature that must fail on-chain.
//
//   npm run spike
//
// Secrets: the fee payer is a `stellar keys` identity; its secret never enters this
// process (transactions are signed by `stellar tx sign`). The ML-DSA seed lives in
// .secrets/ (gitignored) and is never printed. Only sha256(public key) is logged.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  Address,
  Asset,
  BASE_FEE,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { authDigest, authDigestPreimage, authPayload } from "../../packages/client/src/auth.ts";
import { encodeSigData } from "../../packages/client/src/mldsa.ts";
import { loadOrCreateOwnerKey } from "../../packages/client/src/node.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const RPC_URL = process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
const PASSPHRASE = process.env.STELLAR_NETWORK_PASSPHRASE || "Test SDF Network ; September 2015";
const PAYER = process.env.FEE_PAYER_KEY_NAME || "halyard-spike-payer";
const RECIPIENT = "halyard-spike-recipient";
const OWNER_KEY_PATH = `${ROOT}.secrets/mldsa65-owner.json`;
const STROOPS = 10_000_000n;
const FUND_AMOUNT = 100n * STROOPS;
const SEND_AMOUNT = 10n * STROOPS;
const RULE_IDS = [0];

if (PASSPHRASE !== "Test SDF Network ; September 2015") throw new Error("testnet only");

const server = new rpc.Server(RPC_URL);
const nativeSac = Asset.native().contractId(PASSPHRASE);
const txLink = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
const contractLink = (c: string) => `https://stellar.expert/explorer/testnet/contract/${c}`;
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const log = (...a: unknown[]) => console.log("[spike]", ...a);

// ---------- stellar-cli helpers (output of key commands is never printed) ----------

function stellar(args: string[], opts: { input?: string; quiet?: boolean } = {}): { out: string; err: string } {
  try {
    const out = execFileSync("stellar", args, {
      cwd: ROOT,
      input: opts.input,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });
    return { out: out.trim(), err: "" };
  } catch (e) {
    const err = e as { stderr?: string };
    const detail = opts.quiet ? "(output suppressed)" : (err.stderr ?? "").slice(-2000);
    throw new Error(`stellar ${args.slice(0, 2).join(" ")} failed: ${detail}`);
  }
}

/** Like stellar() but keeps stderr, where the CLI reports transaction hashes. Not for key commands. */
function stellarWithLog(args: string[]): { out: string; err: string } {
  const r = spawnSync("stellar", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const stderr = r.stderr ?? "";
  if (r.status !== 0) throw new Error(`stellar ${args.slice(0, 2).join(" ")} failed: ${stderr.slice(-2000)}`);
  return { out: (r.stdout ?? "").trim(), err: stderr };
}

async function ensureIdentity(name: string): Promise<string> {
  let address: string;
  try {
    address = stellar(["keys", "address", name], { quiet: true }).out;
  } catch {
    stellar(["keys", "generate", name, "--network", "testnet", "--fund"], { quiet: true });
    address = stellar(["keys", "address", name], { quiet: true }).out;
    log(`created testnet identity ${name}: ${address}`);
  }
  try {
    await server.getAccount(address);
  } catch {
    stellar(["keys", "fund", name, "--network", "testnet"], { quiet: true });
    log(`funded ${name} via friendbot`);
  }
  return address;
}

// ---------- tx helpers ----------

interface Sent {
  hash: string;
  status: string;
  envelopeBytes: number;
  feeCharged: string;
  resultCode: string;
  /** On-chain execution metrics (core_metrics diagnostic events) and fee split. */
  onchain: Record<string, string>;
}

/** Reads cpu_insn, mem_byte, etc. from the core_metrics diagnostic events and the Soroban fee split from tx meta. */
function onchainMetrics(got: rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of got.diagnosticEventsXdr ?? []) {
    const body = d.event.body;
    if (body.type !== "v0") continue;
    const topics = body.v0.topics.map((t) => {
      if (t.type === "scvError") return t.toString();
      try {
        const v = scValToNative(t);
        return typeof v === "object" ? JSON.stringify(v) : String(v);
      } catch {
        return "";
      }
    });
    if (topics[0] === "core_metrics" && topics[1]) out[topics[1]] = String(scValToNative(body.v0.data));
    if (topics[0] === "error" && !out.firstError) {
      let data = "";
      try {
        data = JSON.stringify(scValToNative(body.v0.data), (_k, v) => (typeof v === "bigint" ? v.toString() : v));
      } catch {
        data = "?";
      }
      out.firstError = `${topics.join("/")}: ${data}`.slice(0, 300);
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

async function buildTx(source: string, op: xdr.Operation) {
  const acct = await server.getAccount(source);
  return new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(op)
    .setTimeout(120)
    .build();
}

async function signAndSend(txXdr: string): Promise<Sent> {
  const signed = stellar(["tx", "sign", "--sign-with-key", PAYER, "--network", "testnet"], { input: txXdr }).out;
  const tx = TransactionBuilder.fromXDR(signed, PASSPHRASE);
  const envelopeBytes = Buffer.from(signed, "base64").length;
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") {
    return { hash: sent.hash, status: "REJECTED_BY_RPC", envelopeBytes, feeCharged: "0", resultCode: sent.errorResult?.result.type ?? "?", onchain: {} };
  }
  const got = await server.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
  let feeCharged = "?";
  let resultCode = "?";
  let onchain: Record<string, string> = {};
  if (got.status === "SUCCESS" || got.status === "FAILED") {
    feeCharged = got.resultXdr.feeCharged.toString();
    resultCode = got.resultXdr.result.type;
    onchain = onchainMetrics(got);
  }
  return { hash: sent.hash, status: got.status, envelopeBytes, feeCharged, resultCode, onchain };
}

function transferOp(from: string, to: string, amount: bigint, auth?: xdr.SorobanAuthorizationEntry[]) {
  return Operation.invokeContractFunction({
    contract: nativeSac,
    function: "transfer",
    args: [new Address(from).toScVal(), new Address(to).toScVal(), nativeToScVal(amount, { type: "i128" })],
    auth,
  });
}

async function simulateView(source: string, contract: string, fn: string, args: xdr.ScVal[]): Promise<unknown> {
  const op = Operation.invokeContractFunction({ contract, function: fn, args });
  const sim = await server.simulateTransaction(await buildTx(source, op));
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error(`${fn} simulation failed: ${(sim as { error?: string }).error}`);
  return scValToNative(sim.result.retval);
}

async function balanceOf(source: string, who: string): Promise<bigint> {
  return BigInt(await simulateView(source, nativeSac, "balance", [new Address(who).toScVal()]) as bigint);
}

// ---------- network limits ----------

async function networkLimits() {
  const id = xdr.ConfigSettingId;
  const keys = [id.configSettingContractComputeV0, id.configSettingContractLedgerCostV0, id.configSettingContractBandwidthV0].map(
    (configSettingId) => xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId })),
  );
  const res = await server.getLedgerEntries(...keys);
  const out: Record<string, number> = {};
  for (const e of res.entries) {
    if (e.val.type !== "configSetting") continue;
    const cs = e.val.configSetting;
    if (cs.type === "configSettingContractComputeV0") {
      out.txMaxInstructions = Number(cs.contractCompute.txMaxInstructions);
      out.txMemoryLimit = cs.contractCompute.txMemoryLimit;
    }
    if (cs.type === "configSettingContractLedgerCostV0") {
      const c = cs.contractLedgerCost;
      Object.assign(out, {
        txMaxDiskReadEntries: c.txMaxDiskReadEntries,
        txMaxDiskReadBytes: c.txMaxDiskReadBytes,
        txMaxWriteLedgerEntries: c.txMaxWriteLedgerEntries,
        txMaxWriteBytes: c.txMaxWriteBytes,
      });
    }
    if (cs.type === "configSettingContractBandwidthV0") out.txMaxSizeBytes = cs.contractBandwidth.txMaxSizeBytes;
  }
  return out;
}

// ---------- the ML-DSA authorized transfer ----------

interface TransferRun {
  sent: Sent;
  measured: Record<string, number | string>;
}

async function mldsaTransfer(
  owner: ReturnType<typeof loadOrCreateOwnerKey>["key"],
  payer: string,
  account: string,
  verifier: string,
  recipient: string,
  corrupt: boolean,
): Promise<TransferRun> {
  // 1. Record-mode simulation: the host tells us which auth entry the account must sign.
  const sim0 = await server.simulateTransaction(await buildTx(payer, transferOp(account, recipient, SEND_AMOUNT)));
  if (!rpc.Api.isSimulationSuccess(sim0) || !sim0.result) throw new Error(`record simulation failed: ${JSON.stringify((sim0 as { error?: string }).error)}`);
  const entries = sim0.result.auth;
  if (entries.length !== 1) throw new Error(`expected exactly one auth entry, got ${entries.length}`);
  const unsigned = entries[0];
  const credType = unsigned.credentials.type;
  if (credType !== "sorobanCredentialsAddress" && credType !== "sorobanCredentialsAddressV2") {
    throw new Error(`unexpected credentials type ${credType}`);
  }
  const credAddr = credType === "sorobanCredentialsAddress" ? unsigned.credentials.address : unsigned.credentials.addressV2;
  if (Address.fromScAddress(credAddr.address).toString() !== account) throw new Error("auth entry is not for the smart account");

  // 2. Sign. The SDK builds the entry's HashIdPreimage and hands us the host's
  //    signature_payload; we turn it into the OZ 0.8.0 auth digest, sign that with
  //    ML-DSA-65 and return the AuthPayload ScVal for credentials.signature.
  const expiration = sim0.latestLedger + 100;
  let signature: Uint8Array = new Uint8Array();
  let sigData: Uint8Array = new Uint8Array();
  let payloadHex = "";
  let digestCheck = "not run";
  const entry = await authorizeEntry(
    unsigned,
    async (_preimage, payload) => {
      payloadHex = hex(payload);
      const digest = authDigest(account, payload, RULE_IDS);
      // Cross-check the hand-written digest against the deployed account's own
      // auth_digest view (OZ AuthDigestPreimage::digest) before signing.
      const onchain = await simulateView(payer, account, "auth_digest", [authDigestPreimage(account, payload, RULE_IDS)]);
      digestCheck = hex(digest) === hex(onchain as Uint8Array) ? "match" : `MISMATCH local=${hex(digest)} onchain=${hex(onchain as Uint8Array)}`;
      if (digestCheck !== "match") throw new Error(`auth digest ${digestCheck}`);
      signature = owner.sign(digest);
      sigData = encodeSigData(owner.publicKey, signature);
      return { signatureScVal: authPayload(verifier, owner.keyData, sigData, RULE_IDS) };
    },
    expiration,
    PASSPHRASE,
  );

  // 3. Enforce-mode simulation with the real signature: runs __check_auth and the
  //    verifier, so the footprint and instruction count include ML-DSA verification.
  const tx1 = await buildTx(payer, transferOp(account, recipient, SEND_AMOUNT, [entry]));
  const sim1 = await server.simulateTransaction(tx1, undefined, "enforce");
  if (!rpc.Api.isSimulationSuccess(sim1)) {
    throw new Error(`enforce simulation with a valid ML-DSA signature failed: ${(sim1 as { error?: string }).error}`);
  }

  // 4. For the negative run, flip one byte of the signature (same length, so the
  //    verifier gets past its format checks and the host ML-DSA check must fail).
  let finalEntry = entry;
  if (corrupt) {
    const badSig = signature.slice();
    badSig[100] ^= 0xff;
    // Same expiration, so authorizeEntry keeps the payload; only the signature bytes differ.
    finalEntry = await authorizeEntry(
      unsigned,
      async () => ({ signatureScVal: authPayload(verifier, owner.keyData, encodeSigData(owner.publicKey, badSig), RULE_IDS) }),
      expiration,
      PASSPHRASE,
    );
  }
  const tx2 = await buildTx(payer, transferOp(account, recipient, SEND_AMOUNT, [finalEntry]));
  const assembled = rpc.assembleTransaction(tx2, sim1).build();
  const sent = await signAndSend(assembled.toXDR());

  const res = sim1.transactionData.build().resources;
  const fp = res.footprint;
  const measured: Record<string, number | string> = {
    credentialsType: credType,
    digestVsOnchainView: digestCheck,
    signaturePayload: payloadHex,
    authEntryBytes: finalEntry.toXDR().length,
    sigDataBytes: sigData.length,
    envelopeBytes: sent.envelopeBytes,
    onchainCpuInsns: sent.onchain.cpu_insn ?? "n/a",
    onchainMemBytes: sent.onchain.mem_byte ?? "n/a",
    declaredInstructions: res.instructions,
    declaredDiskReadBytes: res.diskReadBytes,
    declaredWriteBytes: res.writeBytes,
    footprintReadOnly: fp.readOnly.length,
    footprintReadWrite: fp.readWrite.length,
    minResourceFee: sim1.minResourceFee,
    totalFeeBid: assembled.fee,
    feeCharged: sent.feeCharged,
  };
  return { sent, measured };
}

// ---------- main ----------

async function main() {
  const versions = {
    node: process.version,
    stellarCli: stellar(["--version"]).out.split("\n")[0],
  };
  log("versions", versions);

  // Identities
  const payer = await ensureIdentity(PAYER);
  const recipient = await ensureIdentity(RECIPIENT);
  log("fee payer", payer, "| recipient", recipient);

  // Owner ML-DSA-65 key (secret stays in .secrets/)
  const { key: owner, created } = loadOrCreateOwnerKey(OWNER_KEY_PATH);
  log(`owner ML-DSA-65 key ${created ? "created" : "loaded"}; key_data = sha256(pk) = ${hex(owner.keyData)}`);

  // Build
  for (const c of ["mldsa-verifier", "account"]) {
    log(`building contracts/${c}`);
    stellar(["contract", "build", "--manifest-path", `contracts/${c}/Cargo.toml`]);
  }
  const verifierWasm = "contracts/mldsa-verifier/target/wasm32v1-none/release/starseal_mldsa_verifier.wasm";
  const accountWasm = "contracts/target/wasm32v1-none/release/halyard_account.wasm";

  // Deploy
  const hashesIn = (s: string) => [...s.matchAll(/explorer\/testnet\/tx\/([0-9a-f]{64})/g)].map((m) => m[1]);
  const dv = stellarWithLog(["contract", "deploy", "--wasm", verifierWasm, "--source-account", PAYER, "--network", "testnet"]);
  const verifier = dv.out.split("\n").pop()!.trim();
  log("verifier deployed", verifier, hashesIn(dv.err));
  const da = stellarWithLog([
    "contract", "deploy", "--wasm", accountWasm, "--source-account", PAYER, "--network", "testnet",
    "--", "--verifier", verifier, "--key_data", hex(owner.keyData),
  ]);
  const account = da.out.split("\n").pop()!.trim();
  log("account deployed", account, hashesIn(da.err));

  // Fund the smart account from the G account (native SAC transfer)
  const fundTx = await buildTx(payer, transferOp(payer, account, FUND_AMOUNT));
  const fundSim = await server.simulateTransaction(fundTx);
  if (!rpc.Api.isSimulationSuccess(fundSim)) throw new Error(`fund simulation failed: ${(fundSim as { error?: string }).error}`);
  const fund = await signAndSend(rpc.assembleTransaction(fundTx, fundSim).build().toXDR());
  log("fund account 100 XLM:", fund.status, fund.hash);
  if (fund.status !== "SUCCESS") throw new Error("funding failed");

  const bal = async () => ({ account: await balanceOf(payer, account), recipient: await balanceOf(payer, recipient) });
  const b0 = await bal();

  // Positive: valid ML-DSA signature
  const ok = await mldsaTransfer(owner, payer, account, verifier, recipient, false);
  log("ML-DSA transfer 10 XLM (valid signature):", ok.sent.status, ok.sent.resultCode, ok.sent.hash);
  const b1 = await bal();

  // Negative: corrupted ML-DSA signature, submitted anyway
  const bad = await mldsaTransfer(owner, payer, account, verifier, recipient, true);
  log("ML-DSA transfer 10 XLM (corrupted signature):", bad.sent.status, bad.sent.resultCode, bad.sent.hash);
  const b2 = await bal();

  const limits = await networkLimits();
  const pct = (v: number, max?: number) => (max ? `${((100 * v) / max).toFixed(1)}%` : "n/a");
  const m = ok.measured;
  const usage = {
    instructions: `${m.declaredInstructions} / ${limits.txMaxInstructions} (${pct(m.declaredInstructions as number, limits.txMaxInstructions)})`,
    txSize: `${m.envelopeBytes} / ${limits.txMaxSizeBytes} (${pct(m.envelopeBytes as number, limits.txMaxSizeBytes)})`,
    diskReadBytes: `${m.declaredDiskReadBytes} / ${limits.txMaxDiskReadBytes} (${pct(m.declaredDiskReadBytes as number, limits.txMaxDiskReadBytes)})`,
    writeBytes: `${m.declaredWriteBytes} / ${limits.txMaxWriteBytes} (${pct(m.declaredWriteBytes as number, limits.txMaxWriteBytes)})`,
    onchainCpuInsns: `${m.onchainCpuInsns} / ${limits.txMaxInstructions} (${pct(Number(m.onchainCpuInsns), limits.txMaxInstructions)})`,
    onchainMemory: `${m.onchainMemBytes} / ${limits.txMemoryLimit} (${pct(Number(m.onchainMemBytes), limits.txMemoryLimit)})`,
  };

  const positivePassed = ok.sent.status === "SUCCESS" && b1.account === b0.account - SEND_AMOUNT && b1.recipient === b0.recipient + SEND_AMOUNT;
  const negativePassed = bad.sent.status === "FAILED" && b2.account === b1.account && b2.recipient === b1.recipient;

  const result = {
    network: "testnet",
    versions,
    contracts: { verifier, account, nativeSac },
    links: { verifier: contractLink(verifier), account: contractLink(account) },
    deployTxHashes: { verifier: hashesIn(dv.err), account: hashesIn(da.err) },
    fund: { ...fund, link: txLink(fund.hash) },
    positive: { ...ok.sent, link: txLink(ok.sent.hash), measured: ok.measured },
    negative: { ...bad.sent, link: txLink(bad.sent.hash), measured: bad.measured },
    balancesStroops: { before: b0, afterPositive: b1, afterNegative: b2 },
    limits,
    usage,
    verdict: { positivePassed, negativePassed },
  };
  mkdirSync(`${ROOT}scripts/spike/out`, { recursive: true });
  writeFileSync(`${ROOT}scripts/spike/out/result.json`, JSON.stringify(result, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));

  console.log("\n===== SPIKE RESULT =====");
  console.log(JSON.stringify({ contracts: result.contracts, fund: fund.hash, positive: result.positive, negative: result.negative, usage, verdict: result.verdict }, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  if (!positivePassed || !negativePassed) {
    console.error("SPIKE FAILED");
    process.exit(1);
  }
  console.log("SPIKE PASSED: valid ML-DSA signature moved 10 XLM; corrupted signature was rejected on-chain.");
}

main().catch((e) => {
  console.error("[spike] error:", e instanceof Error ? e.message : e);
  process.exit(1);
});
