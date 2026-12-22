# How Halyard compares

> Testnet only. Not audited. Not for real funds.

[Agent Card](https://github.com/402md/agentcard) (402.md, Stellar x402 Hackathon, April 2026) also gives an AI agent an
Ed25519 key on an OpenZeppelin smart account with an on-chain spending limit. Both are testnet projects. The Agent Card
column was read from its README and source on 2026-12-21; "?" means we could not confirm it there.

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

What Halyard does differently:

- **ML-DSA-65 owner.** The key that can change rules and move everything is post-quantum (FIPS 204), verified on-chain
  with the Protocol 30 host functions. The agent key and the wallet that funds the vault are still Ed25519.
- **Recipients restricted on-chain.** The agent can pay only the addresses the owner listed, enforced by the allowlist
  policy in `__check_auth`, not by the agent's code.
- **No backend and no database.** Nothing of ours runs at run time; the site is static and the vault's state is read
  from the chain.
- **Evidence on-chain.** Every ✅ and ❌ of the demo and the panel runs, and every payment of the showcase vault, is a
  testnet transaction listed in [docs/proof/](proof/). In the x402 demo the settled payment is on-chain; the two
  refused payments stopped at the facilitator and never reached the chain. The two FAILED transactions in that record
  are the same transfers sent directly, outside x402.
- **x402 compatibility finding.** The published `@x402/stellar` verifier refuses a payment if any contract event other than
  the token's `transfer` is emitted, and the two policies on a Halyard agent rule each emit one. We reported this on
  [x402-foundation/x402#3764](https://github.com/x402-foundation/x402/issues/3764#issuecomment-7909129991); details in
  [docs/SPIKE.md](SPIKE.md), section 13.
