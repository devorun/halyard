# How Halyard compares

> Testnet only. Not audited. Not for real funds.

Four other Stellar testnet projects that limit what a key can spend, or protect it against quantum computers. Each was
read from its README and source; we ran none of their code. "Could not verify" means we looked and did not find it, or
could not open it. Projects change, so the table gives the date we read each one.

| Project | What we read | Read on |
|---|---|---|
| [stellar-quantum-vault](https://github.com/brdchy/stellar-quantum-vault) | commit [`da2c56d`](https://github.com/brdchy/stellar-quantum-vault/tree/da2c56d2) | 2026-12-22 |
| [Lifeboat](https://github.com/dotandev/lifeboat) | commit [`0a4ca53`](https://github.com/dotandev/lifeboat/tree/0a4ca535) | 2026-12-22 |
| [Leash](https://github.com/jerrybarry/leash) | commit [`29d9519`](https://github.com/jerrybarry/leash/tree/29d95191) | 2026-12-22 |
| [Agent Card](https://github.com/402md/agentcard) | commit [`e79fe28`](https://github.com/402md/agentcard/tree/e79fe28) | 2026-12-22 |

## At a glance

| | Halyard | stellar-quantum-vault | Lifeboat | Leash | Agent Card |
|---|---|---|---|---|---|
| Made for | An agent that pays | An agent that pays | A person's own account | An agent that pays | An agent that pays |
| Post-quantum owner key (ML-DSA-65), checked on-chain | Yes | Yes | Yes, next to an everyday key | No, a Stellar address | No, a Stellar wallet |
| Separate agent key with a budget | Yes | Yes | No agent key; a daily cap on the everyday key | Yes | Yes |
| List of approved recipients, on-chain | Yes | Yes | Could not verify (none found) | Yes | No |
| Cap per payment | Yes, optional | Yes | Could not verify (none found) | Yes; above it the owner is asked | Yes |
| Built on OpenZeppelin's smart account | Yes | No, its own contract | No, its own account contract | No, its own account contract | Yes |
| Limits checked in `__check_auth`, on ordinary token transfers | Yes | No, payments go through its own contract function | Yes | Yes | Yes |
| Automatic stop after a violation | No | Yes, the session is revoked | Not per violation; a tripwire turns the everyday key off, for every account that watches it, when its key type is proven broken | No; the owner can freeze it | No; the owner can freeze it, per its README |
| Recovery or change of the owner key | No recovery; the contract allows a change, our client does not offer it | Yes, key rotation | Yes, guardians and inheritance | Could not verify | Could not verify |
| x402 with a standard facilitator | No, only with our patched one | Could not verify (none found) | Could not verify (none found) | Yes, per its README; hosted ones not tested yet | Yes, per its README |
| Refused attempts on-chain | Yes, as failed transactions | Yes, as successful calls that return `false` | Yes, as failed transactions | Normally not sent, per its README | Could not verify |
| Try an attack in your browser | Yes, on the [landing page](https://halyard-stellar.vercel.app/) | A dashboard to run yourself; no hosted link found | Yes, per its README; the link returned 404 when we opened it | No hosted link found | Could not verify |

## stellar-quantum-vault

The closest project to Halyard: an ML-DSA-65 key owns the vault and Ed25519 session keys spend from it.

**Its strong side**

- A session that breaks a rule is revoked in the same call. A Halyard agent keeps its remaining budget after a refusal.
- Freeze and rotation of the root key are built in. Halyard has no freeze; its contract allows another owner key
  (OpenZeppelin's signer functions), but our client and panel do not offer it and we have not tested it.
- Each session also has a maximum number of payments per window and an expiry.
- Per its README, its contract tests use real ML-DSA-65 signatures. Our Rust account tests use a mock verifier; real
  signatures are tested in the verifier's own tests and on testnet.

**What Halyard does differently**

- The vault is an OpenZeppelin smart account, so the limits apply to the token's own `transfer`. There, payments go
  through the contract's `execute_session_transfer`.
- A budget belongs to one token. Its `SessionPolicy` has no token field, so amounts of different tokens share one number.
- Halyard makes the keys in the visitor's browser. Its dashboard makes them in a Node server that the user runs.

Could not verify: a hosted demo, or a license (we found no license file).

## Lifeboat

An account for people: an everyday key (Ed25519 or a passkey) plus an ML-DSA-65 key for the day the everyday key can be
forged.

**Its strong side**

- A public tripwire (the "quantum canary") moves accounts to the post-quantum key when somebody proves that a classical
  key can be broken. Halyard's agent and fee-payer keys stay Ed25519, with no such switch.
- Passkeys, guardians, inheritance and sponsored fees. In Halyard, a lost owner key is a lost vault.
- Its everyday-key cap also counts `approve` and `burn`, and it documents its threat model in detail.
- 50 contract tests, and refused attacks recorded on-chain.

**What Halyard does differently**

- It is made for an agent: a separate key, a list of approved recipients, and a rule that one owner signature removes.

Could not verify: its live app and one-button attack story. The README links them, but the links returned 404 on 2026-12-22.

## Leash

A wallet for agents with approved merchants, a cap per payment and a budget per window.

**Its strong side**

- Above the limit the payment is not just refused: the owner is asked, in Telegram, and can approve it once. Halyard
  has no approval step.
- The owner can freeze the wallet and change limits or merchants in place. With Halyard's client the whole rule is replaced.
- x402 with a standard facilitator, per its README (hosted ones are still on its to-do list): its contract emits no events while it checks a payment. Halyard's
  policies do, and hosted facilitators refuse that ([x402 demo](X402.md)). It also supports streaming payments.
- Like Halyard it has an MCP server; it also has a dashboard and 40 contract tests.

**What Halyard does differently**

- The owner key is post-quantum. In Leash the owner is a Stellar address; we found no mention of post-quantum keys.
- Refused attempts can be looked up: the demo, the panel and the landing page send them, and they are recorded as
  failed transactions. Leash checks first and normally sends nothing, per its README; that saves the fee. (Our MCP
  server also sends nothing the chain would refuse, unless its demo flag is on.)

Could not verify: a hosted demo.

## Agent Card

[Agent Card](https://github.com/402md/agentcard) (402.md, Stellar x402 Hackathon, April 2026) also gives an AI agent an
Ed25519 key on an OpenZeppelin smart account with an on-chain spending limit. Both are testnet projects. "?" means we could not
confirm it in its README or source.

| | Halyard | Agent Card |
|---|---|---|
| Owner authorization | ML-DSA-65 key, `External` signer through an on-chain ML-DSA verifier | The owner's Stellar wallet (classic G account), OZ `Delegated` signer |
| Agent authorization | Ed25519 key, `External` signer (OZ Ed25519 verifier) | Ed25519 key, `External` signer (Ed25519 verifier); generated in the browser (`ReviewStep.tsx`) |
| Recipient allowlist | Yes, on-chain policy on the agent rule (muxed addresses refused) | No ("Not a whitelist policy" in their README's non-goals) |
| Spending limit | Yes, OZ rolling-window policy; window chosen by the owner | Yes, OZ rolling-window policy; window fixed at 17,280 ledgers |
| Per-transaction limit | Yes, optional: our `max-payment-policy` on the agent rule ([testnet record](proof/max-payment-2026-12-21.json)) | Yes, their own `tx-max-policy` contract |
| USDC | Yes, in the client and in `npm run demo:usdc` ([testnet record](proof/usdc-2026-12-22.json)); the web panel is XLM only | Yes: USDC is the card's asset |
| x402 | Only with our local, patched facilitator; hosted facilitators refuse the payments (see [x402 demo](X402.md)) | Yes, per their README: a signer file for `@x402/stellar`, settled by OpenZeppelin's hosted facilitator. We did not run it. |
| Backend and database | None: a static site; transactions are built and signed in the browser or the CLI and sent to the public testnet RPC | Next.js API and a Postgres (Neon) database. The API builds the owner's unsigned setup and admin transactions, indexes cards, and fetches the relayer API key from OpenZeppelin. |
| Payment path at run time | Agent → testnet RPC (no Halyard server exists) | Agent → OpenZeppelin facilitator → Stellar; the Agent Card API and database are not in this path (README, and the signer makes no network calls) |
| On-chain proof in the repository | Yes: every tx hash in [docs/proof/](proof/), re-checked by `npm run proof:verify` | ? (no transaction hashes found in the README or the repository) |

Its strong side, per its README: the owner can freeze and unfreeze the card, rotate the agent key and change both limits in
place. Halyard has no freeze, and its client replaces the whole rule instead.

What Halyard does differently from Agent Card:

- **ML-DSA-65 owner.** The key that can change rules and move everything is post-quantum (FIPS 204), verified on-chain
  with the Protocol 30 host functions. The agent key and the wallet that funds the vault are still Ed25519.
- **Recipients restricted on-chain.** The agent can pay only the addresses the owner listed, enforced by the allowlist
  policy in `__check_auth`, not by the agent's code.
- **No backend and no database.** Nothing of ours runs at run time; the site is static and the vault's state is read
  from the chain.
- **Evidence on-chain.** Every ✅ and ❌ of the demo and the panel runs, and the showcase vault's setup, is a
  testnet transaction listed in [docs/proof/](proof/); the /proof page reads that vault's later payments live from Horizon. In the x402 demo the settled payment is on-chain; the two
  refused payments stopped at the facilitator and never reached the chain. The two FAILED transactions in that record
  are the same transfers sent directly, outside x402.
- **x402 compatibility finding.** The published `@x402/stellar` verifier refuses a payment if any contract event other than
  the token's `transfer` is emitted, and the two policies on a Halyard agent rule each emit one. We reported this on
  [x402-foundation/x402#3764](https://github.com/x402-foundation/x402/issues/3764#issuecomment-7909129991); details in
  [docs/SPIKE.md](SPIKE.md), section 13.

## Where Halyard falls short

Read across the four projects, this is what others have and Halyard does not:

- no automatic revoke after a refused payment, and no freeze;
- no owner approval for a payment above the limit;
- no recovery or inheritance of the owner key, no passkeys, and no rotation in our client or panel;
- approved addresses and the cap per payment are fixed when a rule is created: changing them means replacing the rule. The contract
  can change the budget in place, but our client does not offer it;
- x402 works only with our own patched facilitator;
- the web panel handles XLM only.

More limits, in full: [docs/LIMITS.md](LIMITS.md).
