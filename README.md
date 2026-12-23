# Halyard

> **Testnet only. Not audited. Not for real funds.**

[![CI](https://github.com/devorun/halyard/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/devorun/halyard/actions/workflows/ci.yml)

**Give your AI agent a budget, not your keys.** Halyard is a smart account (a "vault") on Stellar. You own it with a
post-quantum key (ML-DSA-65). Your agent gets its own key with a budget per time window, a list of recipients it may pay and,
if you want, a cap per payment. The chain enforces these limits, and one owner signature takes the agent's rights away.

**What is different:** compared with [four similar Stellar projects](docs/COMPARISON.md), Halyard brings together a post-quantum
owner key, an agent budget and a list of approved recipients on a standard OpenZeppelin smart account.

**Who it is for:** developers and teams whose AI agents or bots have to pay (today that usually means handing over a key to the
whole balance), and Stellar users who want a post-quantum owner key.

| [**Try to rob a vault**](https://halyard-stellar.vercel.app/) | [**Video, 2:25**](https://youtu.be/Pty7i3OD2rg) | [**On-chain proof**](https://halyard-stellar.vercel.app/proof) | [**Connect your agent**](#connect-your-agent) |
|---|---|---|---|
| one button, real testnet transactions, no wallet | the whole idea on real transactions | every ✅ and ❌ is a testnet transaction | an MCP server for Claude Code, Cursor, ... |

## Quickstart

**The shortest way (about a minute).** Open [the site](https://halyard-stellar.vercel.app/) and press "Try to rob this vault". Your
browser sets up a vault on testnet and you play a thief who has the agent's key: you choose the address and the amount. The chain refuses, and the
refused transaction has a link.

**Step by step, still nothing to install (about 3 minutes).** Open [/app](https://halyard-stellar.vercel.app/app) and go down the page: Create
vault, Migrate, create the demo agent, sign its rule, then let it pay A ✅, pay an address that is not on the list ❌, exceed the limit ❌
and drain the vault with a stolen key ❌, and revoke it. The ❌ are the point: the chain refuses them, each with its own transaction.

**From a clone (Node 22.18+, nothing else).** One command makes a new vault and runs the story on testnet in about a minute:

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
| [x402](docs/X402.md) | Paying an HTTP endpoint, **only with our local, patched facilitator** | 11/11 |
| [Showcase vault](docs/RUNNING.md#showcase-vault-live-status-on-the-site) | The live status on the site; its rule stays active | 8/8 |

`npm run proof:verify` re-checks all of them. The JSON records are in [docs/proof/](docs/proof/).

## Connect your agent

Any MCP client that starts local servers can pay from a Halyard vault on testnet (stdio only, no port, nothing on npm):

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

## How it works

- **Owner rule.** One ML-DSA-65 key (FIPS 204), checked on-chain by a verifier contract that uses Stellar Protocol 30's host
  functions. Only this key can change rules.
- **Agent rule.** An Ed25519 key that may only call `transfer` on one token, within three policies: OpenZeppelin's rolling spending
  limit, our recipient allowlist and our optional max-payment cap.
- **No backend.** The site is static; transactions are built and signed in the browser or the command line and go to the public
  testnet RPC.

Built on OpenZeppelin's `stellar-accounts` and Starseal's ML-DSA verifier; which code is ours and which is not:
[contracts and tests](docs/RUNNING.md#contracts-and-tests-no-network), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). What
each signature covers, line by line: [docs/SECURITY.md](docs/SECURITY.md). Next to similar projects: [docs/COMPARISON.md](docs/COMPARISON.md).

## Limits (what is mocked or not done yet)

Every point in full: [docs/LIMITS.md](docs/LIMITS.md).

**What Halyard does not protect against**

- **Not audited.** We reviewed it ourselves, with AI agents ([docs/REVIEW.md](docs/REVIEW.md)); that is not an audit.
- **Prompt injection is not prevented**, only bounded: a fooled agent, or a stolen agent key, can pay listed recipients up to the
  budget of every window until you revoke the rule. Our three trials are too few to say how often models are fooled.
- **A stolen owner key** controls everything. In the panel, keys live in the browser tab's memory; a compromised browser can read them.
- **A stolen agent key can block the agent** for one window with 815 tiny payments. No funds are lost; the owner replaces the rule.
- **The cap is per transfer**, so a payment can be split; the spending limit is what bounds the total.
- **Rules are fixed when created.** To change the list or the cap, replace the whole rule. Removing single policies weakens it: an agent
  rule without the allowlist can pay anyone, and one without policies has no limits.
- **Rule expiry is optional**, and off in the demo, the showcase vault and `mcp:setup`. Windows and expiry are counted in ledgers, so
  clock times are approximate.

**What is simplified, mocked or missing**

- **The demo agent is rule-based**, not a model. A, B, C and the "attacker" are test accounts we create, and by default the "old account" that
  migrates into the vault is a temporary one funded by Friendbot.
- **x402 works only with our local, patched facilitator.** No hosted one accepts a Halyard agent's payment today.
- **USDC is in the client, the scripts and the MCP server, not in the panel.** It is Circle's testnet asset without value. One rule covers one token.
- **Wallet migration** moves native XLM only. Tested with the real Varial extension; Fordefi, Klever and Bitget are untested. Varial's scan
  may warn about the site.
- **Rust account tests use a mock ML-DSA verifier**, because that SDK version's test host lacks the host functions. Real ML-DSA is covered by the
  verifier's own tests and every testnet run. Test tokens are test assets, and `W…` addresses are tested on testnet only.
- **Refused payments are normally never sent.** The demos send them on purpose, with hand-built resources, so that the refusal is on-chain. If
  two policies refuse, the one that runs first gives the error code.
- **Testnet moves.** It can be reset, its entries expire (extended until about 2027-03-22), and its rent price can jump: on
  2026-12-22 it rose several hundred times and a rule's first payment cost up to 192 test XLM in fees. The network's size target was then raised; on
  2026-12-23 the same step cost 0.047 XLM. It can happen again. Above a transaction's fee limit, about 429 XLM, no new vault can be set up.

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

License: [MIT](LICENSE). [CLAUDE.md](CLAUDE.md) holds the rules for the AI coding assistant used in this repository.
