// "Connect your agent" on the landing page: the MCP settings to copy, and one recorded refusal (docs/proof/mcp-<date>.json,
// read at build time). The request is an example; the call, the answer and the transaction are the record's.
import { Link } from "react-router";
import { ArrowRight, ExternalLink } from "lucide-react";
import type { McpSummary } from "../lib/proof-runs.ts";
import { shortId } from "../lib/live.ts";
import { CopyButton, explorerTx, Ext, REPO, repoFile, SectionHead } from "./ui.tsx";

const SETUP = "npm run mcp:setup";
const SETTINGS = `{
  "mcpServers": {
    "halyard": {
      "command": "node",
      "args": [
        "<repo>/packages/mcp/src/main.ts",
        "--agent",
        "<repo>/.secrets/mcp/<run id>/agent.json"
      ]
    }
  }
}`;

export function ConnectAgent({ refusal }: { refusal: McpSummary }) {
  const to = shortId(refusal.to, 4, 4);
  return (
    <section className="section" id="connect" aria-labelledby="connect-title">
      <div className="container">
        <SectionHead
          id="connect-title"
          eyebrow="MCP server"
          title="Connect your agent."
          tone="The chain keeps the limits."
          lede={
            <>
              Claude Code, Cursor or any other MCP client can pay from a testnet vault with two tools:{" "}
              <span className="mono">vault_status</span> and <span className="mono">pay</span>. The server runs on your machine and
              never opens the owner key file.
            </>
          }
        />
        <div className="connect reveal">
          <div className="card connect-card">
            <h3>1. Make a vault</h3>
            <p className="muted small">
              In a <Ext href={`${REPO}#connect-your-agent`}>clone of the repository</Ext>, after <span className="mono">npm ci</span>:
            </p>
            <div className="code-line">
              <code>{SETUP}</code>
              <CopyButton value={SETUP} label="setup command" />
            </div>
            <h3>2. Give your client these settings</h3>
            <p className="muted small">The setup prints them with your own paths filled in. They hold a file path, no key.</p>
            <div className="code-block">
              <CopyButton value={SETTINGS} label="MCP settings" />
              <pre tabIndex={0} role="region" aria-label="MCP client settings"><code>{SETTINGS}</code></pre>
            </div>
          </div>
          <div className="card connect-card">
            <h3>3. Ask it to pay</h3>
            <p className="muted small">Here to an address the owner did not list. The request is an example; the answer is from a recorded run with a demo flag. By default a refused payment is never sent.</p>
            <ol className="chat">
              <li className="chat-you">
                <span className="chat-who">You</span>
                <p>Pay {refusal.amount} {refusal.token} to {to}</p>
              </li>
              <li className="chat-tool">
                <span className="chat-who">Agent calls</span>
                <p className="mono">pay {refusal.token} {refusal.amount} → {to}</p>
              </li>
              <li className="chat-no">
                <span className="chat-who">Halyard answers ❌</span>
                <p>{refusal.answer.replace(refusal.to, to)}</p>
              </li>
            </ol>
            <div className="connect-links">
              <Ext href={explorerTx(refusal.tx)}>The refused transaction <ExternalLink size={12} aria-hidden /></Ext>
              <Link to="/proof?run=mcp">All MCP calls <ArrowRight size={12} aria-hidden /></Link>
            </div>
          </div>
        </div>
        <p className="connect-note muted small">
          Halyard does not stop prompt injection. It limits the damage: a fooled agent can still pay listed recipients, up to the
          budget of each window, until you revoke it. In our three trials no model was fooled, so none tested the chain.{" "}
          <Ext href={repoFile("docs/MCP.md", "#prompt-injection-trials")}>Read the trials <ExternalLink size={12} aria-hidden /></Ext>
        </p>
        <p className="connect-note muted small">
          The setup asks you for a password and stores the owner key encrypted with it, so an agent that can read your files does
          not get the key. The agent&rsquo;s own key is not encrypted. A malicious program on the same machine is still a risk
          while you type the password.
        </p>
      </div>
    </section>
  );
}
