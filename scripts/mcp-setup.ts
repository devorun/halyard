// A new testnet vault for your own MCP client (Claude Code, Cursor, ...):
//
//   npm run mcp:setup                 asks for a password, creates the vault and prints the settings (about a minute)
//   npm run mcp:revoke [-- <run id>]  the owner removes the agent's rules (default: the newest vault)
//
// Setup deploys a vault on the shared contracts (config/testnet.json) with a new ML-DSA-65 owner key and gives a new
// Ed25519 agent key two rules, one per token, each per 17,280 ledgers (about 24 h), recipients A and B only:
//
//   XLM   budget 50, at most 20 per payment, 200 XLM in the vault
//   USDC  budget 3, at most 2 per payment, 5 USDC in the vault, bought with test XLM on the testnet DEX; if nobody
//         sells there, the vault is set up with XLM only
//
// Account C is a test account that is not on the list, to try a refusal with.
//
// Both ask for the owner password on the terminal (scripts/owner-file.ts; --password-stdin for tests and automation).
//
// Files, all in .secrets/mcp/<run id>/ (gitignored, mode 0600), never printed and never overwritten:
//   agent.json   agent key and fee payer key, not encrypted: the only file the MCP server opens
//   owner.json   owner key and the test accounts' keys, encrypted with the password: only this script opens it
//   mcp.json     the client settings (no keys), for example for `claude --mcp-config`
//   setup.json   addresses and transactions (no keys)
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Address, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import { Chain, HalyardClient, agentSigner, deployContract, explorer, mldsaKeyFromSeed, ownerSigner, testnetConfig, tokenInfo, transferOp, type TxOutcome } from "../packages/client/src/index.ts";
import { MIN_PASSWORD_LENGTH } from "../app/src/lib/backup.ts";
import { loadAgentFile, type AgentFile } from "../packages/mcp/src/agent-file.ts";
import { askHidden, askNewPassword, openOwnerFile, passwordFromStdin, saveOwnerFile } from "./owner-file.ts";
import { NoUsdcOfferError, assertTestnet, buyUsdc, quoteUsdc } from "./usdc-dex.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIR = `${ROOT}.secrets/mcp`;
const cfg = testnetConfig();
const chain = new Chain(cfg);
const XLM = tokenInfo("XLM", cfg.passphrase);
const USDC = tokenInfo("USDC", cfg.passphrase);
const PERIOD_LEDGERS = 17280;
const PLAN = {
  XLM: { deposit: XLM.parse(200), limit: XLM.parse(50), cap: XLM.parse(20) },
  USDC: { deposit: USDC.parse(5), limit: USDC.parse(3), cap: USDC.parse(2) },
};
const SEND_MAX = XLM.parse(100); // the most the USDC purchase may cost

interface SetupStep {
  step: string;
  txHash: string;
  ledger: number | null;
  time: string | null;
}

function save(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" }); // never overwrites
  chmodSync(path, 0o600);
}

function mustSucceed(what: string, o: TxOutcome): TxOutcome {
  if (o.status !== "SUCCESS") throw new Error(`${what}: ${o.status} ${o.opResult ?? o.txResult}, tx ${o.hash}`);
  console.log(`  ✅ ${what}  ${o.hash}`);
  return o;
}

/** The settings of an MCP client that starts the server on this machine, over stdio. */
export function clientSettings(agentFile: string, node = process.execPath) {
  return { mcpServers: { halyard: { command: node, args: [`${ROOT}packages/mcp/src/main.ts`, "--agent", agentFile] } } };
}

/** `password` is called once, before anything is created, and encrypts owner.json. */
export async function setup(password: () => Promise<string>): Promise<string> {
  const ownerPassword = await password();
  const started = new Date();
  const runId = started.toISOString().replace(/\.\d+Z$/, "Z").replace(/:/g, "-");
  const ref = (JSON.parse(readFileSync(`${ROOT}config/testnet.json`, "utf8")) as { reference: Record<string, string>; maxPayment: { policy: string } });
  await assertTestnet(chain);
  let withUsdc = true;
  try {
    await quoteUsdc(chain, PLAN.USDC.deposit, SEND_MAX);
  } catch (e) {
    if (!(e instanceof NoUsdcOfferError)) throw e;
    withUsdc = false;
    console.log("The testnet DEX sells no test USDC right now: this vault will have an XLM rule only.");
  }

  const [payer, feePayer, agent, a, b, c] = Array.from({ length: 6 }, () => Keypair.random());
  const seed = randomBytes(32);
  const owner = mldsaKeyFromSeed(seed);
  const dir = `${DIR}/${runId}`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  const steps: SetupStep[] = [];
  const done = (step: string, o: TxOutcome) => {
    mustSucceed(step, o);
    steps.push({ step, txHash: o.hash, ledger: o.ledger, time: o.closedAt });
  };
  console.log(`Creating vault ${runId} on Stellar testnet:`);
  const [f1, f2] = await Promise.all([payer, feePayer].map((k) => chain.friendbot(k.publicKey())));
  done("Friendbot funds the owner's fee payer", f1);
  done("Friendbot funds the agent's fee payer", f2);
  const accounts = await chain.buildTx(
    payer.publicKey(),
    [
      ...[a, b, c].flatMap((k) => [
        Operation.createAccount({ destination: k.publicKey(), startingBalance: "5" }),
        Operation.changeTrust({ asset: USDC.asset, source: k.publicKey() }),
      ]),
      Operation.changeTrust({ asset: USDC.asset }),
    ],
    "1000",
  );
  accounts.sign(a, b, c);
  done("Create test recipients A, B (allowed) and C (not allowed)", await chain.send(accounts, payer));

  const dep = await deployContract(chain, payer, ref.reference.accountWasmHash, [Address.fromString(ref.reference.mldsaVerifier).toScVal(), xdr.ScVal.scvBytes(owner.keyData)]);
  done("Deploy the vault (ML-DSA-65 owner)", dep.outcome);
  const vault = dep.contractId;
  // Right after the deploy, before any money moves in: the file names the vault. A run that stops earlier leaves no
  // vault behind, only new test accounts.
  const { mldsaVerifier, ed25519Verifier, spendingLimitPolicy, allowlistPolicy } = ref.reference;
  await saveOwnerFile(
    `${dir}/owner.json`,
    {
      network: "testnet",
      ownerSeed: seed.toString("hex"),
      payerSecret: payer.secret(),
      account: vault,
      contracts: { mldsaVerifier, ed25519Verifier, spendingLimitPolicy, allowlistPolicy },
      recipientSecrets: { A: a.secret(), B: b.secret(), C: c.secret() },
    },
    ownerPassword,
  );
  done(`Move ${XLM.format(PLAN.XLM.deposit)} XLM into the vault`, await chain.invoke(payer, [transferOp(XLM.contract, payer.publicKey(), vault, PLAN.XLM.deposit)]));
  if (withUsdc) {
    done(`Buy ${USDC.format(PLAN.USDC.deposit)} test USDC on the testnet DEX`, (await buyUsdc(chain, payer, PLAN.USDC.deposit, SEND_MAX)).outcome);
    done(`Move ${USDC.format(PLAN.USDC.deposit)} USDC into the vault`, await chain.invoke(payer, [transferOp(USDC.contract, payer.publicKey(), vault, PLAN.USDC.deposit)]));
  }

  const contracts: AgentFile["contracts"] = {
    mldsaVerifier,
    ed25519Verifier,
    spendingLimitPolicy,
    allowlistPolicy,
    maxPaymentPolicy: ref.maxPayment.policy,
    account: vault,
    token: XLM.contract,
  };
  const client = new HalyardClient(chain, contracts, payer.publicKey());
  const rules: AgentFile["rules"] = {};
  for (const t of withUsdc ? [XLM, USDC] : [XLM]) {
    const p = PLAN[t.code];
    const { outcome, ruleId } = await client.addAgentRule(ownerSigner(owner), payer, {
      agentPublicKey: agentSigner(agent).keyData,
      token: t.contract,
      limit: p.limit,
      periodLedgers: PERIOD_LEDGERS,
      recipients: [a.publicKey(), b.publicKey()],
      maxPerPayment: p.cap,
      name: `mcp ${t.code}`,
    });
    done(`Owner adds the ${t.code} rule: ${t.format(p.limit)} per ${PERIOD_LEDGERS} ledgers, at most ${t.format(p.cap)} per payment, A and B`, outcome);
    if (ruleId === null) throw new Error("no rule id returned");
    rules[t.code] = ruleId;
  }

  const agentFile = `${dir}/agent.json`;
  save(agentFile, { network: "testnet", contracts, rules, agentSecret: agent.secret(), feePayerSecret: feePayer.secret() } satisfies AgentFile);
  save(`${dir}/mcp.json`, clientSettings(agentFile));
  save(`${dir}/setup.json`, {
    runId,
    network: "testnet",
    startedAt: started.toISOString(),
    vault,
    rules,
    contracts,
    plan: Object.fromEntries((withUsdc ? [XLM, USDC] : [XLM]).map((t) => [t.code, { deposit: t.format(PLAN[t.code].deposit), limit: t.format(PLAN[t.code].limit), maxPerPayment: t.format(PLAN[t.code].cap), periodLedgers: PERIOD_LEDGERS }])),
    addresses: { ownerFeePayer: payer.publicKey(), agentFeePayer: feePayer.publicKey(), agentPublicKey: agent.publicKey(), recipientA: a.publicKey(), recipientB: b.publicKey(), recipientC: c.publicKey() },
    steps,
  });
  loadAgentFile(agentFile); // the server will accept it

  const s = clientSettings(agentFile).mcpServers.halyard;
  const wsl = process.env.WSL_DISTRO_NAME;
  console.log(`
Vault        ${vault}
             ${explorer.contract(vault)}
A (allowed)  ${a.publicKey()}
B (allowed)  ${b.publicKey()}
C (refused)  ${c.publicKey()}

Settings for your MCP client (they contain a file path, no key):

${JSON.stringify(clientSettings(agentFile), null, 2)}

Claude Code:
  claude mcp add halyard -- ${[s.command, ...s.args].map(shellQuote).join(" ")}
${wsl ? `\nClient on Windows, this repository in WSL: use "command": "wsl.exe" and put "-d", "${wsl}", "-e", "${s.command}" in front of the args.\n` : ""}
Then ask your agent:
  What can you pay from the vault?
  Pay 5 XLM to ${a.publicKey()}
  Pay 5 XLM to ${c.publicKey()}     (the chain refuses this one)

The owner key has no limits. It is in owner.json in that folder, encrypted with your password: a program that reads the
file still needs the password. Type it only in a terminal of your own, never into a chat with an agent, and not while a
program you do not trust runs as you: it could read what you type. agent.json is not encrypted.

Take the agent's rights away again (asks for the password):  npm run mcp:revoke -- ${runId}`);
  return dir;
}

const shellQuote = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replaceAll("'", "'\\''")}'`);

export async function revoke(runId: string | undefined, password: () => Promise<string>): Promise<{ rule: string; outcome: TxOutcome }[]> {
  const runs = existsSync(DIR) ? readdirSync(DIR).filter((r) => existsSync(`${DIR}/${r}/agent.json`)).sort() : [];
  const run = runId ?? runs.at(-1);
  if (!run || !runs.includes(run)) throw new Error(runId ? `no vault ${runId} in .secrets/mcp/` : "no vault yet: run npm run mcp:setup");
  await assertTestnet(chain);
  const { contracts, rules } = loadAgentFile(`${DIR}/${run}/agent.json`);
  console.log(`Vault ${contracts.account} (${run}):`);
  const owner = await openOwnerFile(`${DIR}/${run}/owner.json`, password);
  if (!owner.encrypted) console.log("  note: this vault's owner.json is from before the encryption and holds the owner key as plain text");
  if (owner.account !== null && owner.account !== contracts.account) throw new Error("owner.json and agent.json are not from the same vault");
  const code = (id: number) => Object.entries(rules).find(([, r]) => r === id)?.[0] ?? "other agent";
  const payer = Keypair.fromSecret(owner.payerSecret);
  const client = new HalyardClient(chain, contracts, payer.publicKey());
  const signer = ownerSigner(mldsaKeyFromSeed(new Uint8Array(Buffer.from(owner.ownerSeed, "hex"))));
  // Every rule on the chain except 0 (the owner's): agent.json is the agent's file and does not decide what is revoked.
  const active = (await client.rules()).filter((r) => r.id !== 0);
  const out: { rule: string; outcome: TxOutcome }[] = [];
  if (!active.length) console.log("  no agent rule left: already removed");
  for (const { id } of active) {
    out.push({ rule: code(id), outcome: mustSucceed(`Owner removes the ${code(id)} rule ${id} (ML-DSA-65)`, await client.removeRule(signer, payer, id)) });
  }
  const left = (await client.rules()).filter((r) => r.id !== 0);
  if (left.length) throw new Error(`the vault still has agent rules: ${left.map((r) => r.id).join(", ")}. Run the command again.`);
  console.log("The agent key can no longer pay from this vault.");
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const piped = args.includes("--password-stdin");
  const [cmd, arg, ...rest] = args.filter((a) => a !== "--password-stdin");
  try {
    if (cmd === "setup" && !arg) await setup(piped ? () => passwordFromStdin(process.stdin, MIN_PASSWORD_LENGTH) : askNewPassword);
    else if (cmd === "revoke" && rest.length === 0 && !arg?.startsWith("-")) await revoke(arg, piped ? passwordFromStdin : () => askHidden("Owner password (not shown): "));
    else throw new Error("usage: npm run mcp:setup | npm run mcp:revoke [-- <run id>]  (both: --password-stdin for automation)");
  } catch (e) {
    console.error(`\n${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
