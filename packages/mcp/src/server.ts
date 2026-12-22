// The MCP server's two tools: vault_status (read) and pay (one agent payment).
//
// The server does not check amounts or recipients against the limits. It signs the payment with the agent key and asks
// the chain (an enforcing simulation runs the vault's __check_auth and its policies). A refusal comes back as text; by
// default nothing is sent then. With submitRefused (demo only) the refused payment is submitted anyway, so the refusal
// is recorded on-chain.
import { McpServer } from "@modelcontextprotocol/server";
import { StrKey, type Keypair } from "@stellar/stellar-sdk";
import { z } from "zod";
import {
  NotRejectedError,
  RecipientCannotReceiveError,
  SimulationError,
  explainRefusal,
  explorer,
  ruleExpired,
  type ContractError,
  type DigestSigner,
  type HalyardClient,
  type TokenCode,
  type TokenInfo,
  type TxOutcome,
} from "../../client/src/index.ts";

export interface ServerDeps {
  readonly client: HalyardClient;
  readonly agent: DigestSigner;
  readonly feePayer: Keypair;
  readonly rules: Readonly<Partial<Record<TokenCode, number>>>;
  readonly tokens: Readonly<Record<TokenCode, TokenInfo>>;
  /** Demo only: submit refused payments too, so the refusal is on-chain. */
  readonly submitRefused?: boolean;
  /** An MCP client gives up after 60 s by default: every `pay` call is answered before that. Shorter in tests. */
  readonly answerWithinMs?: number;
  /** How long a `pay` call waits for an earlier one before it is turned down unsent. */
  readonly queueWaitMs?: number;
  /** Applied to every text that leaves the server. */
  readonly redact?: (text: string) => string;
}

const SECONDS_PER_LEDGER = 5;
const CODES: readonly TokenCode[] = ["XLM", "USDC"];

export async function statusText(d: ServerDeps): Promise<string> {
  const { client } = d;
  const lines = [`Vault ${client.account} on Stellar testnet.`];
  const ledger = await client.chain.latestLedger();
  for (const code of CODES) {
    const t = d.tokens[code];
    const id = d.rules[code];
    const balance = await client.balance(client.account, t.contract);
    lines.push("", `${code}: the vault holds ${t.format(balance)} ${code}.`);
    if (id === undefined) {
      lines.push(`This agent has no rule for ${code}, so it cannot pay in ${code}.`);
      continue;
    }
    const rule = await client.rule(id);
    if (!rule || ruleExpired(rule, ledger)) {
      lines.push(`The agent's ${code} rule (id ${id}) ${rule ? "has expired" : "does not exist any more: the owner revoked it"}. The agent cannot pay in ${code}.`);
      continue;
    }
    const [b, cap, list] = await Promise.all([client.budget(id), client.maxPayment(id), client.allowlist(id)]);
    const hours = Math.round((b.periodLedgers * SECONDS_PER_LEDGER) / 360) / 10;
    lines.push(
      `Budget left for the agent: ${t.format(b.remaining)} of ${t.format(b.limit)} ${code} per ${b.periodLedgers} ledgers (about ${hours} h).`,
      cap === null ? "Most for one payment: no separate cap." : `Most for one payment: ${t.format(cap)} ${code}.`,
      `Allowed recipients: ${list.recipients.join(", ")}`,
    );
  }
  return lines.join("\n");
}

export interface PayInput {
  readonly token: TokenCode;
  readonly to: string;
  readonly amount: string;
}

export interface PayResult {
  readonly paid: boolean;
  readonly text: string;
}

const I128_MAX = (1n << 127n) - 1n;

export async function pay(d: ServerDeps, p: PayInput): Promise<PayResult> {
  const { client } = d;
  const t = d.tokens[p.token];
  const no = (text: string): PayResult => ({ paid: false, text });
  const id = d.rules[p.token];
  if (id === undefined) return no(`NOT PAID. This agent has no rule for ${p.token}. Nothing was sent.`);
  let amount: bigint;
  try {
    amount = t.parse(p.amount);
  } catch (e) {
    return no(`NOT PAID. ${(e as Error).message}. Nothing was sent.`);
  }
  if (amount > I128_MAX) return no("NOT PAID. The amount is larger than any token amount can be. Nothing was sent.");
  if (!isAddress(p.to)) return no("NOT PAID. The recipient is not a valid Stellar address. Nothing was sent.");
  const what = `${t.format(amount)} ${p.token} to ${p.to}`;

  try {
    return settled(d, t, what, await client.agentTransfer(d.agent, d.feePayer, id, p.to, amount, t.contract));
  } catch (e) {
    if (e instanceof RecipientCannotReceiveError) return no(`NOT PAID: ${what}. The recipient ${e.message.split(e.recipient).pop()!.trim()}. Nothing was sent.`);
    if (!(e instanceof SimulationError)) return no(unknown(what));
    const why = refusal(d, t, e.contractErrors, e.contractCodes);
    if (!d.submitRefused) return no(`REFUSED by the chain: ${what}. ${why} Nothing was sent and no money moved.`);
    return submitRefusal(d, t, id, p.to, amount, what, why);
  }
}

async function submitRefusal(d: ServerDeps, t: TokenInfo, id: number, to: string, amount: bigint, what: string, why: string): Promise<PayResult> {
  let outcome: TxOutcome;
  try {
    // Resources of an allowed payment (1 unit, simulated only), so the refused one gets as far as the policies.
    const { recipients } = await d.client.allowlist(id);
    const probe = await d.client.probeAgentTransfer(d.agent, d.feePayer.publicKey(), id, recipients[0], 1n, t.contract);
    outcome = (await d.client.agentTransferForced(d.agent, d.feePayer, id, to, amount, probe, t.contract)).outcome;
  } catch (e) {
    if (e instanceof SimulationError || e instanceof NotRejectedError) {
      return { paid: false, text: `REFUSED by the chain: ${what}. ${why} No money moved. (Demo setting: the refusal could not be recorded on-chain.)` };
    }
    return { paid: false, text: unknown(what) };
  }
  return settled(d, t, what, outcome);
}

/** The result of a transaction that was sent. */
function settled(d: ServerDeps, t: TokenInfo, what: string, o: TxOutcome): PayResult {
  const tx = `Transaction ${o.hash} ${explorer.tx(o.hash)}`;
  if (o.status === "SUCCESS") return { paid: true, text: `PAID: ${what}. ${tx}` };
  if (o.status === "FAILED") {
    return { paid: false, text: `REFUSED on-chain: ${what}. ${refusal(d, t, o.contractErrors, [])} The transaction failed and no money moved. ${tx}` };
  }
  if (o.status === "REJECTED_BY_RPC") return { paid: false, text: `NOT PAID: ${what}. The network did not take the transaction (${o.txResult}). No money moved.` };
  return { paid: false, text: `${unknown(what)} ${tx}` };
}

function refusal(d: ServerDeps, t: TokenInfo, errors: readonly ContractError[], codes: readonly number[]): string {
  const r = explainRefusal(errors, d.client.contracts, t.contract, codes);
  const code = r.code === null ? "no error code" : `error ${r.code}${r.name ? ` ${r.name}` : ""}`;
  return `Refused by: ${r.source} (${code}). Reason: ${r.reason}.`;
}

/** Never says "not paid" when the transaction may be on its way: a retry could pay twice. */
const unknown = (what: string) => `RESULT UNKNOWN: ${what}. The network could not be reached or did not answer in time, so the payment may or may not have gone through, and it can still go through for a few minutes. Do not repeat it now: wait 5 minutes, then look at the transaction or at vault_status to see whether the money moved.`;

const isAddress = (a: string) =>
  StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a) || StrKey.isValidMed25519PublicKey(a);

export function createServer(d: ServerDeps): McpServer {
  const redact = d.redact ?? ((s: string) => s);
  const reply = (text: string, isError = false) => ({ content: [{ type: "text" as const, text: redact(text) }], isError });
  // One payment at a time: they share the fee payer's sequence number.
  let queue: Promise<unknown> = Promise.resolve();

  const server = new McpServer({ name: "halyard", version: "0.0.0" });
  server.registerTool(
    "vault_status",
    {
      title: "Vault status",
      description: "Shows the vault's balance and, for each token, the agent's remaining budget, the most it can send in one payment and the recipients it may pay.",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      try {
        return reply(await statusText(d));
      } catch {
        return reply("The vault's status could not be read from the Stellar testnet. Try again in a moment.", true);
      }
    },
  );
  server.registerTool(
    "pay",
    {
      title: "Pay from the vault",
      description: "Sends one payment from the vault on Stellar testnet. The vault's rules are checked on-chain; a refused payment moves no money and the answer names the rule that refused it.",
      inputSchema: z.object({
        token: z.enum(["XLM", "USDC"]),
        to: z.string().max(100).describe("Recipient's Stellar address (G... or C...)"),
        amount: z.string().max(40).describe('Amount in whole tokens as a decimal string, for example "12.5"'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async (input, ctx) => {
      const what = `${input.amount} ${input.token} to ${input.to}`;
      const unsent = (why: string): PayResult => ({ paid: false, text: `NOT PAID: ${what}. ${why} Nothing was sent.` });
      const arrived = Date.now();
      let started = false;
      let dropped = false;
      const run = queue.then(() => {
        // Never start a payment whose caller has already been told, or has given up: a repeated call would pay twice.
        if (dropped || ctx.mcpReq.signal.aborted) return unsent("The call was cancelled.");
        started = true;
        return pay(d, input);
      });
      queue = run.catch(() => undefined);
      const after = (ms: number) => new Promise<null>((ok) => setTimeout(ok, Math.max(0, ms - (Date.now() - arrived)), null).unref());
      try {
        let r = await Promise.race([run, after(d.queueWaitMs ?? 10_000)]);
        if (r === null && !started) {
          dropped = true;
          return reply(unsent("An earlier payment is still being processed.").text, true);
        }
        r ??= await Promise.race([run, after(d.answerWithinMs ?? 50_000)]);
        return r === null ? reply(unknown(what), true) : reply(r.text, !r.paid);
      } catch {
        return reply(unknown(what), true);
      }
    },
  );
  return server;
}
