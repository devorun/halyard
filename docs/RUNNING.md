# Running Halyard: every command

> Testnet only. Not audited. Not for real funds.

The short version is the [Quickstart](../README.md#quickstart) in the README. This page has every script, what it does and what to expect.

## From a clone

Prerequisites: Node 22.18+ (`engines`: 22.x) and, only for building and testing the contracts, Rust 1.91+ with the
`wasm32v1-none` target and Stellar CLI 30.0.1+. Linux, macOS or WSL. No account, key or secret is needed: the
scripts that use testnet create their own keys in `.secrets/` (gitignored).

```sh
git clone https://github.com/devorun/halyard && cd halyard
npm ci                                   # exact versions from package-lock.json

# checks that need no network (CI runs these too, plus clippy and the build)
npm run typecheck && npm run app:typecheck
npm run app:test && npm run test:digest && npm run test:client && npm run test:mcp
(cd contracts && cargo test) && (cd contracts/mldsa-verifier && cargo test)   # the first run compiles for a few minutes

# read-only on testnet: re-check the recorded transactions against Horizon and the RPC
npm run proof:verify

# the site on this machine
npm run app:build && npm run preview -w app   # Vite prints the local address (localhost only)
```

What to expect:

- `npm run proof:verify` starts with `.env not found. Continuing without it.`: that is fine, no `.env` is needed. It checks
  the reference run (26/26), the showcase vault (8/8, and that its agent rule is still active), the x402 demo
  (11/11), the max-payment demo (12/12, and that the policy still runs the recorded wasm) and the USDC demo (16/16, and
  that the asset is Circle's testnet USDC), the MCP run (17/17) and the prompt-injection record (16/16). Horizon's status and ledger are the check of record. The contract error codes are also read from the public
  RPC, which keeps transactions for about a week; older ones are reported as not checked, which is not a failure.
  Of each kind it takes the newest record; a run of your own `demo:max-payment` is checked in addition to ours.
- `npm run preview -w app` serves the build with the same security headers as `vercel.json`. On WSL with
  `virtioproxy` networking Vite may report every port as in use; then use the live site, or serve `app/dist` with any
  static server bound to 127.0.0.1 (add the headers from `vercel.json` to check the CSP).

The commands below send testnet transactions. `npm run demo` deploys new contracts and **replaces** the reference run
(`docs/proof/latest.json`, [REFERENCE_RUN.md](REFERENCE_RUN.md) after `npm run proof:readme`, and `config/testnet.json` after `npm run config:gen`); to repeat it
without touching the reference, use `npm run demo -- --regression`.

## The testnet demo (one command)

```sh
npm install
npm run demo            # builds the 5 contracts, deploys them on testnet, runs the whole scenario
npm run proof:verify    # checks every tx hash of the run against Horizon (and ❌ error codes via the RPC)
npm run demo -- --regression   # same run, written only to docs/proof/regression-<run id>.json
```

`npm run demo`:

1. Generates new testnet keys into `.secrets/demo/<run id>.json` (gitignored, never printed), funds the
   user's G account and the agent's fee payer with Friendbot, uploads and deploys the contracts.
2. Migration: the user's G account sends 1,000 XLM to the Halyard account.
3. The owner, with an ML-DSA-65 signature, adds the agent rule: at most 50 XLM per 120 ledgers
   (about 10 minutes), to recipients A and B only.
4. The agent (Ed25519 key, its own fee payer) pays A 20 XLM ✅ and B 25 XLM ✅.
5. The agent tries A 10 XLM more ❌ (limit), C 5 XLM ❌ (not listed), A's muxed `M` address ❌ and B's muxed
   `W` address ❌.
6. Stolen agent key: an attacker with a copy of the key tries the whole balance to A ❌ and to itself ❌.
7. The owner removes the agent rule with an ML-DSA-65 signature; the next agent transfer ❌.

Every ✅ and every ❌ is a real testnet transaction. Rejected transfers are submitted anyway and fail on-chain;
the script checks that each one failed with the expected contract error code. Each run writes
`docs/proof/<run id>.json` and `docs/proof/latest.json` (step, expected and actual result, tx hash, ledger, time,
error code, stellar.expert link, contract IDs, fees) and exits with code 1 if any step differs from its expectation.

Environment variables (all optional, testnet defaults; to change them, copy [.env.example](../.env.example) to `.env`, which `npm run demo` and `npm run proof:verify` read if it exists):

| Variable | Default |
|---|---|
| `STELLAR_RPC_URL` | `https://soroban-testnet.stellar.org` |
| `STELLAR_NETWORK_PASSPHRASE` | `Test SDF Network ; September 2015` (anything else is refused) |
| `FRIENDBOT_URL` | `https://friendbot.stellar.org` |
| `HORIZON_URL` | `https://horizon-testnet.stellar.org` (used by `proof:verify`) |
| `HALYARD_SKIP_BUILD` | unset; `1` uses the wasm files already in `contracts/**/target` |

**If testnet is reset**, the reference contract IDs and tx hashes disappear from the network, but
`npm run demo` sets everything up again from scratch. Past runs stay archived in [docs/proof/](proof/).
Regression runs (`--regression`) leave `latest.json`, [REFERENCE_RUN.md](REFERENCE_RUN.md) and `config/testnet.json` untouched. The web
panel's end-to-end testnet run is recorded in
[docs/proof/panel-e2e-2026-12-15.json](proof/panel-e2e-2026-12-15.json)
(`npm run proof:verify -- docs/proof/panel-e2e-2026-12-15.json`).

## Max per payment (demo)

```sh
npm run demo:max-payment   # about a minute; writes docs/proof/max-payment-<date>.json, once per day (UTC)
```

Creates a new vault on the shared contracts whose agent rule has all three policies: 100 XLM per 17,280 ledgers (about
24 hours), at most **10 XLM per payment**, recipients A and B. The agent then pays:

| Payment | Result | Recorded run ([2026-12-21](proof/max-payment-2026-12-21.json)) |
|---|---|---|
| A 4 XLM (below the cap) | ✅ | `fa849878702c1b1308bda33294ce777d139e21746aa174a30e428721da18b31f` |
| B 10 XLM (exactly the cap) | ✅ | `f3e5e6cffc52a1e05c74e69674b78fd5fd35d98310248738a72947893d8a3f87` |
| A 10.0000001 XLM (one stroop over) | ❌ 111 on-chain | `319b1e4ce03c1de135ed7c290e58455b77d3ba7d54305e15324b9d1c00718195` |
| C 5 XLM (not listed, below the cap) | ❌ 15 on-chain | `039112dcae9f4a495b8ed88f8f6d31448409a9d556f9b42043c99f6a7c7661bd` |

It reuses the deployed policy after checking its wasm hash on-chain, replaces nothing, and stops if a proof file for the
day (UTC) already exists. In the panel the cap is the optional "Max per payment (XLM)" field of the agent rule. The run is
also on [/proof](https://halyard-stellar.vercel.app/proof?run=max-payment).

## USDC (demo)

```sh
npm run demo:usdc   # about 75 seconds; writes docs/proof/usdc-<date>.json
```

One command, no faucet and no CAPTCHA: the script funds new testnet accounts with Friendbot and **buys 5 USDC with test
XLM on the testnet DEX** (`pathPaymentStrictReceive`, about 2.3 XLM on 2026-12-22, never more than 100). The USDC is
Circle's testnet asset, issuer
[`GBBD47IF…FLA5`](https://developers.circle.com/stablecoins/usdc-contract-addresses); neither it nor test XLM has any
value. The contracts are the same as for XLM. A new vault gets an agent rule for USDC: 3 USDC per 17,280 ledgers (about 24
hours), at most 2 USDC per payment, recipients A and B.

| Step | Result | Recorded run ([2026-12-22](proof/usdc-2026-12-22.json)) |
|---|---|---|
| A 2 USDC (within the limit) | ✅ | `294738f8687fb01429c673bf5b91605ce7b6ee111722cfbfb30036a27b922e23` |
| A 2.0000001 USDC (over the cap per payment) | ❌ 111 on-chain | `05a95adf33fd029606ef40dde7d096dedbf84d041dd1aa984b7910516a785b32` |
| B 1.5 USDC (1 USDC left in the window) | ❌ 3221 on-chain | `8bb0598e7335cf62007c06856567be43a58895d109bb77d98dcb69122e1bcc97` |
| C 0.5 USDC (not listed) | ❌ 15 on-chain | `470b0e0366c866b19f1217270e40fc64ab292fafbd331d06c028462f6f543d84` |
| A 1 XLM with the same rule (the vault holds 5 XLM) | ❌ 3002 on-chain | `77395e9b5d821d83e0d26c978762925d047a1eef47117e4f2ab2117be963d103` |
| The owner removes the rule (ML-DSA-65) | ✅ | `96e3e03143e38f7f6da46badff979a005d2270ff3b63ee8caa41da1a16084f2d` |
| A 0.5 USDC after that | ❌ 3000 on-chain | `e27d91a8487749e0c6f83bcdd1f938d97b7a37827687a61e961ace1100a049cd` |

The client and the demo script support USDC; the web panel is XLM only (see [Limits](LIMITS.md)).
If the DEX has no offer, the script says so before creating anything and shows the alternative: `npm run usdc:wallet`
creates an account with a USDC trustline, a person requests USDC for it at
[faucet.circle.com](https://faucet.circle.com) (Stellar Testnet), and `npm run demo:usdc -- --wallet` uses it. The run is
also on [/proof](https://halyard-stellar.vercel.app/proof?run=usdc).

## Showcase vault (live status on the site)

The landing page's live status reads a separate **showcase vault** whose agent rule stays active (it is never
revoked): 50 XLM per 17,280 ledgers (24 h at 5 s per ledger, `docs/SPIKE.md` section 8), recipients A and B,
on the shared contracts of the reference run. The reference proof is not touched.

```sh
npm run showcase:setup    # once: new keys in .secrets/showcase/ (gitignored), vault, rule, A 12 + B 8 XLM
npm run config:gen        # adds the vault ID to config/testnet.json
npm run showcase:pay      # a small agent payment (default 1 XLM to A; --to B --amount 2), e.g. before a demo
npm run proof:verify      # checks latest.json, the newest showcase-<date>.json (rule still active) and x402-<date>.json
```

The spending window rolls: 24 h after a payment its amount counts again as free budget.

### Keeping the testnet entries alive

Contract instances, wasm code and persistent storage on Stellar have a time to live (TTL) and are archived when it
runs out. Every panel vault uses the shared reference contracts and the account wasm, and the landing page reads the
showcase vault, so those entries must stay live. `npm run ttl:extend` extends them on testnet (anyone may extend any
entry; nothing else changes):

```sh
npm run ttl:extend -- --dry-run    # read only: each entry and how many days it still lives
npm run ttl:extend                 # extends every entry that lives less than 60 days to 60 days (--days 1..180)
```

The entries: the instance and wasm code of the five shared contracts, the account wasm, and the showcase vault's
instance, storage (context rules, signers, policies), the policies' entries for it and its XLM balance entry, found
from the footprints of the showcase vault's own transactions on Horizon. The fee payer is a new Friendbot account kept
in memory; no key is read. Rent grows with size and time, so the script splits the work into several transactions.
Run on 2026-12-22 with `--days 90`: 23 entries, 4 transactions, about 519 testnet XLM, every entry live until ledger
7,928,001 (about 2027-03-22). Run again on 2026-12-22 for the new max-payment policy: 25 entries, 1 transaction
(`74d964d1b596ce165beb9077acee088ee28ae07846cd0e30bea3fb95617aedc8`), about 82 testnet XLM, live until ledger
7,933,790. Vaults made in the panel by visitors are not extended.

## Contracts and tests (no network)

```sh
(cd contracts && cargo test)                  # account, allowlist policy, agent scenarios (soroban-sdk 28)
(cd contracts/mldsa-verifier && cargo test)   # ML-DSA verifier: valid / corrupted signatures (soroban-sdk 30)
for c in account allowlist-policy ed25519-verifier max-payment-policy spending-limit-policy mldsa-verifier; do
  stellar contract build --manifest-path contracts/$c/Cargo.toml
done
npm run test:digest && npm run test:client && npm run test:x402 && npm run typecheck
```

| Path | What |
|---|---|
| `contracts/account` | Halyard smart account (OpenZeppelin `stellar-accounts` 0.8.0): ML-DSA owner rule, Ed25519 agent rules |
| `contracts/allowlist-policy` | Our recipient allowlist policy for the agent rule |
| `contracts/max-payment-policy` | Our optional per-payment cap for the agent rule |
| `contracts/spending-limit-policy` | OpenZeppelin's rolling-window spending limit policy (example contract) |
| `contracts/ed25519-verifier` | OpenZeppelin's Ed25519 verifier (example contract), for the agent key |
| `contracts/mldsa-verifier` | Starseal's ML-DSA verifier, for the owner key |
| `packages/client` | TypeScript client: deploy, owner operations (ML-DSA), agent transfers (Ed25519), balance / budget / rule reads |
| `agent/agent.ts` | Rule-based demo agent |
| `scripts/demo.ts` | The one-command testnet scenario |
| `scripts/max-payment-demo.ts` | The max-payment demo |
| `scripts/usdc-demo.ts`, `usdc-dex.ts`, `usdc-wallet.ts` | The USDC demo, the purchase on the testnet DEX, and an optional account that holds test USDC |
| `scripts/x402/`, `patches/` | x402 demo: local facilitator, resource server, client, and our patch for the verifier |

Scenario tests (agent within limit, over limit, unlisted recipient, stolen key, approve/burn/other token,
owner-only operations, muxed recipients, zero amount, window reset, revocation):
`contracts/account/tests/agent_scenarios.rs`. Map of scenarios to tests: [docs/SPIKE.md](SPIKE.md) section 10.

## Day-1 spike (testnet)

An ML-DSA-65 authorized XLM transfer through an OpenZeppelin smart account on Stellar **testnet**, plus a
corrupted-signature transfer that must fail on-chain. Results: [docs/SPIKE.md](SPIKE.md).

```sh
npm run spike            # build, deploy, fund, transfer, negative test (uses stellar-cli identities)
npm run measure:ledgers  # read-only: testnet ledger close times
```

Third-party code: see [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
