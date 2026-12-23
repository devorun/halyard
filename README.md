<p align="center">
  <img src="docs/images/cover.png" width="100%" alt="Halyard. Give your AI agent a budget, not your keys. Testnet only. Not audited. Not for real funds. On the right, a closed round vault door with the Halyard sail in its centre.">
</p>

> **Testnet only. Not audited. Not for real funds.**

Halyard is a vault for your AI agent's money: the agent gets its own key, and the blockchain itself refuses any payment by
the agent that is above the budget you set or goes to an address you have not approved.

<p align="center">
  <a href="https://halyard-stellar.vercel.app/"><img src="docs/images/button-rob.png" height="46" alt="Try to rob a vault"></a>&nbsp;
  <a href="https://youtu.be/Pty7i3OD2rg"><img src="docs/images/button-video.png" height="46" alt="Watch the video, 2:25"></a>&nbsp;
  <a href="https://halyard-stellar.vercel.app/proof"><img src="docs/images/button-proof.png" height="46" alt="See the on-chain proof"></a>
</p>

<p align="center">
  <img src="docs/images/rob-the-vault.gif" width="640" alt="Animation of a real run: a thief with the agent's key asks for 1,000 XLM to an unknown address and presses Rob the vault. The answer is Refused. The vault held 1,000 XLM before and holds 1,000 XLM after.">
</p>

<p align="center">
  <sub>A real run on testnet, the practice network of the Stellar blockchain, where the currency (XLM) is free test money. Waits shortened.
  <a href="https://stellar.expert/explorer/testnet/tx/4884f6cba219ebb5b1be8b147e150004780a0daf7e7755a4bb144fe0a4028c20">See the refused transaction</a>.</sub>
</p>

## The problem and the answer

- **Problem:** an AI agent or bot that has to pay usually gets a key to the whole balance. If the key leaks or the agent is fooled, all of it can go.
- **Answer:** the agent gets its own key with a budget per time window, a list of approved recipients and, if you want, a cap per payment.
- **Who enforces it:** the vault's contracts (programs on the Stellar blockchain), not the agent, and not a server of ours: there is none.
- **You stay the owner:** one signature takes the agent's rights away. Your key is post-quantum: made to resist quantum computers.
- **Who it is for:** developers and teams whose agents have to pay ([connect yours](#connect-your-agent)), and Stellar users who want a post-quantum owner key.

## How it works

```mermaid
flowchart TB
  owner["<b>Owner key</b><br/>ML-DSA-65, post-quantum"]
  agent["<b>Agent key</b><br/>Ed25519, limited"]

  subgraph chain[" "]
    vault["<b>Vault</b><br/>OpenZeppelin smart account<br/>checks who signed"]
    rule["<b>Agent rule</b><br/>this key, one token, transfers only"]
    limit["<b>Spending limit</b><br/>within the budget?"]
    list["<b>Allowlist</b><br/>approved recipient?"]
    cap["<b>Max payment</b> (optional)<br/>within the cap?"]
    all{"Every<br/>check yes?"}
  end

  paid["<b>Paid</b><br/>to an approved recipient"]
  refused["<b>Refused</b><br/>the money stays in the vault"]

  owner -->|"changes rules, no limits"| vault
  agent -->|"asks for a payment"| vault
  vault --> rule
  rule --> limit & list & cap
  limit & list & cap --> all
  all -->|"yes"| paid
  all -->|"no"| refused

  classDef key fill:#0F2E2A,stroke:#2DD4BF,color:#F5F7F8
  classDef box fill:#16191E,stroke:#59616C,color:#F5F7F8
  classDef ok fill:#0D3325,stroke:#34D399,color:#F5F7F8
  classDef bad fill:#3A1620,stroke:#FB7185,color:#F5F7F8
  class owner,agent key
  class vault,rule,limit,list,cap,all box
  class paid ok
  class refused bad
  style chain fill:transparent,stroke:#2DD4BF,stroke-width:1.5px,stroke-dasharray:6 5
```

Everything inside the dashed line is checked on-chain, by contracts (programs) on Stellar.

- **Vault.** A smart account: an account whose rules are a program on the chain. It is OpenZeppelin's standard one.
- **Owner rule.** One ML-DSA-65 key (a post-quantum signature standard, FIPS 204), checked on-chain by a verifier contract that uses Stellar
  Protocol 30's host functions. Only this key can change rules, and it has no limits.
  To change the list of recipients, it replaces the agent rule.
- **Agent rule.** An Ed25519 key (the usual kind on Stellar) that may only call `transfer` on one token, within three policies (contracts that can
  refuse a payment): OpenZeppelin's rolling spending limit, our recipient allowlist and our optional max-payment cap.
- **No backend.** The site is static; transactions are built and signed in the browser or the command line and go to the public
  testnet RPC (the network's access point).

Built on OpenZeppelin's `stellar-accounts` and Starseal's ML-DSA verifier; which code is ours and which is not:
[contracts and tests](docs/RUNNING.md#contracts-and-tests-no-network), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). What
each signature covers, line by line: [docs/SECURITY.md](docs/SECURITY.md).

## Quickstart

**The shortest way (about a minute).** Open [the site](https://halyard-stellar.vercel.app/) and press "Try to rob this vault". Your
browser sets up a vault on testnet and you play a thief who has the agent's key: you choose the address and the amount. The chain refuses, and the
refused transaction has a link.

**Step by step, still nothing to install (about 3 minutes).** Open [/app](https://halyard-stellar.vercel.app/app) and go down the page: Create
vault, Migrate (move test money into it), create the demo agent, sign its rule, then let it pay A ✅, pay an address that is not on the list ❌, exceed the limit ❌
and drain the vault with a stolen key ❌, and revoke it. The ❌ are the point: the chain refuses them, each with its own transaction.

**From a clone (Node 22.18+, nothing else).** After `npm ci`, one command (`demo:max-payment`) makes a new vault and runs the story on testnet in about a minute:

```sh
git clone https://github.com/devorun/halyard && cd halyard && npm ci
npm test && npm run build    # no network: the JavaScript tests, then the site (Rust tests: docs/RUNNING.md)
npm run demo:max-payment    # new vault, agent rule, 2 payments ✅ and 2 refusals ❌, with transaction links
npm run proof:verify        # read-only: checks our recorded transactions, and your run, against Horizon and the RPC
```

No account, key or `.env` is needed (`.env not found` is fine): the scripts make their own testnet keys in `.secrets/`. The demo writes one record
per day (UTC) and stops if that file exists. The full scenario, with our contracts built and deployed from source, needs Rust and the Stellar
CLI: `npm run demo -- --regression`. All commands: [docs/RUNNING.md](docs/RUNNING.md).

## What is recorded on testnet

| Run | Shows | Transactions |
|---|---|---|
| [Reference run](docs/REFERENCE_RUN.md) | ML-DSA-65 owner, agent payments, 7 refusals, stolen key, revoke | 26/26 as expected |
| [Max per payment](docs/proof/max-payment-2026-12-21.json) | The cap: 10 XLM passes, 10.0000001 fails | 12/12 |
| [USDC](docs/proof/usdc-2026-12-22.json) | The same policies on Circle's testnet USDC | 16/16 |
| [MCP server](docs/MCP.md#recorded-run-no-model) | An MCP client pays and is refused (fixed calls, no model) | 17/17 |
| [Prompt-injection trials](docs/MCP.md#prompt-injection-trials) | Three real models; none was fooled, so none tested the chain | 16/16 |
| [x402](docs/X402.md) | Paying an HTTP endpoint (x402 is a protocol for paid web requests), **only with our local, patched facilitator** (the service that settles the payment) | 11/11 |
| [Showcase vault](docs/RUNNING.md#showcase-vault-live-status-on-the-site) | The live status on the site; its rule stays active | 8/8 |

`npm run proof:verify` re-checks all of them. The JSON records are in [docs/proof/](docs/proof/).

## Screenshots

**The panel**, [/app](https://halyard-stellar.vercel.app/app): one accepted payment (bottom) and three refused ones, each with its transaction.

<p align="center">
  <img src="docs/images/screen-panel.png" width="100%" alt="Four results in the panel. Accepted: the agent pays A 10 XLM. Refused: 41 XLM to A, more than the budget left, error 3221; 5 XLM to C, not on the list, error 15; 990 XLM to an attacker with the stolen agent key, error 15.">
</p>

**The proof page**, [/proof](https://halyard-stellar.vercel.app/proof): what we expected, what the chain did, and the transaction.

<p align="center">
  <img src="docs/images/screen-proof.png" width="100%" alt="Rows 17 to 24 of the reference run on the proof page: two agent payments accepted, then six attempts refused, with expected and actual result, error code, transaction hash, ledger and time.">
</p>

**The robbery**, on [the home page](https://halyard-stellar.vercel.app/): the balance is read from the chain before and after.

<p align="center">
  <img src="docs/images/screen-robbery.png" width="420" alt="Result card of the robbery: Refused. This address is not on the list. In the vault before: 1,000 XLM. In the vault after: 1,000 XLM. Error 15, RecipientNotAllowed, with a link to the refused transaction.">
</p>

## Connect your agent

MCP is the protocol that AI apps such as Claude Code and Cursor use to call outside tools. Any MCP client that starts local servers can pay from a Halyard vault on testnet (stdio only, no port, nothing on npm):

```sh
npm run mcp:setup     # asks for a password, then about a minute: a new vault, rules for XLM and USDC, the settings to copy
npm run mcp:revoke    # later: asks for the password and removes the agent's rules
```

The server has two tools, `vault_status` and `pay`. It checks no limit itself: it asks the chain and sends nothing the chain
would refuse. From the recorded run, whose demo flag sends refused payments anyway:

```text
You          Pay 5 XLM to GDBE…V5ST
Agent calls  pay XLM 5 → GDBE…V5ST
Halyard      REFUSED on-chain [...] Refused by: allowlist (error 15 RecipientNotAllowed)
```

**The owner key is encrypted, the agent key is not.** `owner.json` is encrypted with your password, so an agent that can read your
files does not get the owner key. Run both commands in a terminal of your own, not through the agent. A malicious program running as you
can still read the password while you type it. Details, transcripts and [what stays risky](docs/MCP.md#the-owner-key-and-its-password):
[docs/MCP.md](docs/MCP.md).

## What is different

Compared with [four similar Stellar projects](docs/COMPARISON.md), Halyard brings together a post-quantum owner key, an agent budget and a
list of approved recipients on a standard OpenZeppelin smart account. The closest one shares the first three points but has its own contract. The comparison also says what the others do better.

## Limits (what is mocked or not done yet)

The most important ones. **The full list is in [docs/LIMITS.md](docs/LIMITS.md).**

- **Not audited.** We reviewed it ourselves, with AI agents ([docs/REVIEW.md](docs/REVIEW.md)); that is not an audit.
- **Prompt injection is not prevented**, only bounded. Hidden instructions can still fool an agent; a fooled agent, or a stolen agent key, can
  pay listed recipients up to the budget of every window until you revoke the rule.
- **A stolen owner key controls everything, and a lost one without a backup is a lost vault.** In the panel, keys live in the browser tab's memory; a compromised browser can read them.
- **x402 works only with our local, patched facilitator.** No hosted one accepts a Halyard agent's
  payment today.
- **The demo agent is rule-based**, not a model. The recipients and the "attacker" are test accounts we create.
- **Rust account tests use a mock ML-DSA verifier.** Real ML-DSA is covered by the verifier's own tests and every testnet run.
- **Testnet moves.** It can be reset, and its fees can jump, as they did on 2026-12-22.

## Documentation

| | |
|---|---|
| [RUNNING.md](docs/RUNNING.md) | Every command, the demos, environment variables, contracts and tests |
| [MCP.md](docs/MCP.md) | The MCP server, the owner password, recorded run, prompt-injection trials |
| [PANEL.md](docs/PANEL.md) | The web panel: keys, backup, your own wallet, hosting |
| [SECURITY.md](docs/SECURITY.md) | The security model, with links to the code |
| [LIMITS.md](docs/LIMITS.md) | Everything that is mocked, simplified or not done |
| [X402.md](docs/X402.md) | The x402 demo, our patch and the upstream status |
| [REVIEW.md](docs/REVIEW.md) | Our reviews: findings and what happened to them |
| [REFERENCE_RUN.md](docs/REFERENCE_RUN.md) | Contract IDs and the 26 transactions of the reference run |
| [COMPARISON.md](docs/COMPARISON.md) | Halyard next to four similar projects |
| [SPIKE.md](docs/SPIKE.md) | Research notes and measurements |

**Next:** x402 with hosted facilitators needs the event check fixed upstream
([#3764](https://github.com/x402-foundation/x402/issues/3764), [#4788](https://github.com/x402-foundation/x402/issues/4788), open pull request
[#4796](https://github.com/x402-foundation/x402/pull/4796)) and a higher fee ceiling; `npm run x402:probe` repeats our test.

[![CI](https://github.com/devorun/halyard/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/devorun/halyard/actions/workflows/ci.yml)

License: [MIT](LICENSE). [CLAUDE.md](CLAUDE.md) holds the rules for the AI coding assistant used in this repository.
