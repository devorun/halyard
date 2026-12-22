// Halyard MCP server (stdio only, Stellar testnet only). Started by an MCP client with the settings that
// `npm run mcp:setup` prints:
//
//   node packages/mcp/src/main.ts --agent <path to agent.json> [--demo-submit-refused]
//
// --demo-submit-refused   for proof runs: payments the chain refuses are submitted anyway and fail on-chain, which costs
//                         the agent's fee payer a fee. Without it a refused payment is never sent.
//
// stdout carries the protocol only; stderr gets start and error messages without any key.
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { Keypair } from "@stellar/stellar-sdk";
import { Chain, HalyardClient, TESTNET_PASSPHRASE, agentSigner, testnetConfig, tokenInfo } from "../../client/src/index.ts";
import { loadAgentFile, redactor } from "./agent-file.ts";
import { createServer } from "./server.ts";

async function main(args: string[]): Promise<void> {
  const submitRefused = args.includes("--demo-submit-refused");
  const [flag, path, ...rest] = args.filter((a) => a !== "--demo-submit-refused");
  if (flag !== "--agent" || !path || rest.length) throw new Error("usage: node packages/mcp/src/main.ts --agent <path to agent.json> [--demo-submit-refused]");
  const cfg = testnetConfig(); // refuses any other passphrase in the environment
  const file = loadAgentFile(path);
  const chain = new Chain(cfg, 25); // answers before an MCP client gives up (60 s by default)
  const network = await chain.server.getNetwork().catch(() => null);
  if (!network) throw new Error("the Stellar testnet RPC cannot be reached");
  if (network.passphrase !== TESTNET_PASSPHRASE) throw new Error("the RPC is not on Stellar testnet: refusing to start");

  const feePayer = Keypair.fromSecret(file.feePayerSecret);
  const deps = {
    client: new HalyardClient(chain, file.contracts, feePayer.publicKey()),
    agent: agentSigner(Keypair.fromSecret(file.agentSecret)),
    feePayer,
    rules: file.rules,
    tokens: { XLM: tokenInfo("XLM", cfg.passphrase), USDC: tokenInfo("USDC", cfg.passphrase) },
    submitRefused,
    redact: redactor(file),
  };
  serveStdio(() => createServer(deps), { onerror: () => console.error("[halyard-mcp] protocol error") });
  console.error(`[halyard-mcp] ready: vault ${file.contracts.account}, testnet${submitRefused ? ", DEMO: refused payments are submitted" : ""}`);
}

await main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(`[halyard-mcp] ${e instanceof Error ? e.message : "could not start"}`);
  process.exit(1);
});
