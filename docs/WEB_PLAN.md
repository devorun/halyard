# Halyard web plan

> Drafted on day 4 from the design document (`docs/2026-12-14-halyard-design.md`) and the owner's day-4 brief.
> The brief referred to an attached web plan that did not reach the session; this file reconstructs it from the
> decisions in that brief. Owner: replace or correct anything here that differs from your original plan.

## Goal

A judge opens the site, needs no wallet, and in a few clicks: creates a vault → migrates XLM into it → gives an agent a
limited right to spend → runs the agent and watches ✅ / ❌ happen on-chain → revokes the agent. Every step is a real
testnet transaction with a link.

## Routes

| Route | Content | Status (day 4) |
|---|---|---|
| `/` | Landing page: what Halyard is, why ML-DSA, why limited agents, link to the panel | placeholder |
| `/app` | The working panel (lazy-loaded chunk) | built |
| `/proof` | Reference run from `docs/proof/`, live Horizon check | placeholder |

No video, no wallet connection, no x402 on day 4.

## Panel flow (`/app`)

1. **Create vault.** In the browser: ML-DSA-65 key (from a 32-byte random seed) and a temporary testnet fee-payer
   G account funded by Friendbot. The Halyard account contract is deployed from the account wasm hash already on the
   ledger (one new instance per user). Each step shows its state and its tx link.
2. **Migrate.** XLM from the fee-payer G account into the vault, amount typed by the user. Comparison card:
   "Old account: Ed25519, quantum-vulnerable / Vault: ML-DSA-65".
3. **Backup.** Encrypted backup file download and restore. Reloading the page forgets the keys; the panel says so
   and points to restore.
4. **Agent rule.** Limit (XLM), window (minutes, converted to ledgers at 5 s per ledger; both shown), recipients
   (at most 20; M and W addresses refused in the UI too). Signed with ML-DSA. The demo agent's Ed25519 key is
   generated in the browser and labelled "demo agent".
5. **Live agent.** Buttons: pay A, pay an address not on the list, exceed the limit, stolen key: drain everything,
   plus free amount and recipient. Every click sends a real tx; rejected ones go on-chain too (`submitForced`).
   Result ✅ / ❌, tx hash link and the contract error in plain words (3221 limit, 15 not listed, 13 muxed /
   invalid recipient, 3000 no rule). When both policies would refuse, "rejected by a policy (limit or allowlist)".
6. **Status card.** Vault balance, remaining budget, time until the window releases, active rules.
7. **Revoke.** One button, ML-DSA signed. Afterwards the agent buttons give ❌ (3000).

## Decisions

- Client: our own `packages/client`. Smart Account Kit is not used (ML-DSA signer compatibility not verified, extra
  unaudited dependency).
- Fee payer: a temporary testnet G account generated in the browser and funded by Friendbot.
- The ML-DSA key lives in memory only. Encrypted backup with WebCrypto (PBKDF2-SHA256, 600,000 iterations,
  AES-256-GCM); no extra crypto package. No key in localStorage, on a server, in a log or in a URL.
- Shared contracts (ML-DSA verifier, Ed25519 verifier, both policies) come from the reference deployment. Only the
  account contract is deployed per user, from its on-chain wasm hash. IDs, the wasm hash, URLs and the passphrase
  live in the public `config/testnet.json` (generated from the reference run by `npm run config:gen`); `VITE_`
  variables are optional overrides only, so Vercel needs no environment variables. Nothing secret.
- Hosting: Vercel free plan (static build), or any static host.

## Design language

Dark theme, one accent colour (teal `#5eead4`), Inter and JetBrains Mono self-hosted through `@fontsource`
(SIL OFL 1.1), lucide icons (ISC). No third-party scripts, CDNs or analytics.

## Additions (owner's day-4 brief)

1. **Testnet reset risk.** The proof archive stays in `docs/proof/`. If live data cannot be fetched (RPC down,
   testnet reset, shared contracts missing), the page shows "testnet data cannot be reached" with the reason and a
   pointer to the archive; it never stays blank.
2. **CSP.** `connect-src` lists the testnet RPC, Horizon and Friendbot. When the video is added, `frame-src` gets
   `https://www.youtube-nocookie.com`. Test every CSP change on a Vercel preview deploy first (`vite preview`
   serves the same headers locally).
3. **Code splitting.** `/app` is lazy-loaded so the landing page stays light (separate chunk).
4. **Freeze.** No push to `main` after the deadline (29 December 2026, 23:00 Europe/Istanbul).
5. **CAP number.** The CAP number for ML-DSA in Soroban is checked against the CAP text before it is written on
   the site.
6. **Honesty section.** Lists only the dependencies that are really used (check `package.json` and the build).
7. **Vercel ↔ GitHub.** The owner connects Vercel to the GitHub repository once, personally. No token is shared.
   The Vercel root directory is the repository root, not `app/`, because the panel imports `packages/client` from
   outside `app/` and the npm workspace installs `node_modules` at the root.

## Out of scope (day 4)

Landing page content, proof page content, video, wallet connection, x402, mainnet.
