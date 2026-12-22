// agent.json: everything the MCP server may know. Written by `npm run mcp:setup`, read once at start. It holds the
// agent's Ed25519 key and the key of the account that pays its fees. The owner key is in owner.json, which only the
// setup and revoke scripts open; the server refuses any other file name before reading and any unknown field after it.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";

const contract = z.string().refine((s) => StrKey.isValidContract(s));
const secret = z.string().refine((s) => StrKey.isValidEd25519SecretSeed(s));
const ruleId = z.number().int().min(1); // 0 is the owner's rule

const schema = z.strictObject({
  network: z.literal("testnet"),
  contracts: z.strictObject({
    mldsaVerifier: contract,
    ed25519Verifier: contract,
    spendingLimitPolicy: contract,
    allowlistPolicy: contract,
    maxPaymentPolicy: contract,
    account: contract,
    token: contract,
  }),
  /** One rule per token. */
  rules: z.strictObject({ XLM: ruleId.optional(), USDC: ruleId.optional() }),
  agentSecret: secret,
  feePayerSecret: secret,
});

export type AgentFile = z.infer<typeof schema>;

export function loadAgentFile(path: string): AgentFile {
  if (basename(path) !== "agent.json") throw new Error("--agent must point to an agent.json written by npm run mcp:setup");
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("agent.json cannot be read or is not JSON"); // the parser's own message could quote the file
  }
  const r = schema.safeParse(raw);
  if (!r.success) {
    const where = [...new Set(r.error.issues.map((i) => i.path.join(".") || "top level"))].join(", ");
    throw new Error(`agent.json is not valid (testnet only; check: ${where})`); // field names only, never values
  }
  return r.data;
}

/** Removes the file's two secret keys from any text that leaves the server. */
export function redactor(f: Pick<AgentFile, "agentSecret" | "feePayerSecret">): (text: string) => string {
  const secrets = [f.agentSecret, f.feePayerSecret].flatMap((s) => [s, Buffer.from(Keypair.fromSecret(s).rawSecretKey()).toString("hex")]);
  return (text) => secrets.reduce((t, s) => t.replaceAll(s, "[secret]"), text);
}
