# Halyard

[![CI](https://github.com/devorun/halyard/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/devorun/halyard/actions/workflows/ci.yml)

**Protect ownership · Constrain autonomy · Verify everything**

A self-custodial, serverless smart-account vault for AI agents, combining post-quantum owner authorization with
on-chain recipient restrictions and verifiable spending policies.

> Testnet only. Not audited. Not for real funds.

- **Demo video (2:10):** https://youtu.be/NS012IEV6Xk
- **Live site (Stellar testnet):** https://halyard-stellar.vercel.app, with the panel at
  [/app](https://halyard-stellar.vercel.app/app)
- **Proof:** [/proof](https://halyard-stellar.vercel.app/proof) on the site, and every transaction hash in
  [docs/proof/](docs/proof/)

## What

Halyard is a Stellar smart account whose owner key is post-quantum (ML-DSA-65).
The owner can delegate limited spending power to an agent or app (Ed25519 key,
per-period budget, recipient allowlist) and revoke it with a single ML-DSA signature.

## Who

- **Developers and teams building AI agents or bots that need to pay.** Today, giving an agent a key usually means
  giving it the whole balance. With Halyard the agent's key can only spend within a budget per period and only to the
  addresses the owner listed, enforced on-chain, and the owner can revoke it with one signature.
- **Stellar users who want a post-quantum owner key.** The key that controls the vault and its rules is ML-DSA-65
  (FIPS 204), verified on-chain.

## How to run

**Without installing anything:** open [/app](https://halyard-stellar.vercel.app/app) on the live site. "Create vault"
makes a testnet vault in the tab (no wallet, no sign-up), and the panel walks through migration, backup, the agent rule,
the agent's ✅ / ❌ payments and revocation. [/proof](https://halyard-stellar.vercel.app/proof) lists the recorded runs.

**From a clone.** Prerequisites: Node 22.18+ (`engines`: 22.x) and, for the contracts, Rust 1.91+ with the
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
- `npm run preview -w app` serves the build with the same security headers as `vercel.json`. On WSL with
  `virtioproxy` networking Vite may report every port as in use; then use the live site, or serve `app/dist` with any
  static server bound to 127.0.0.1 (add the headers from `vercel.json` to check the CSP).

The commands below send testnet transactions. `npm run demo` deploys new contracts and **replaces** the reference run
(`docs/proof/latest.json`, the table below and `config/testnet.json` after `npm run config:gen`); to repeat it
without touching the reference, use `npm run demo -- --regression`.

### The testnet demo (one command)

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

Environment variables (all optional, testnet defaults; to change them, copy [.env.example](.env.example) to `.env`, which `npm run demo` and `npm run proof:verify` read if it exists):

| Variable | Default |
|---|---|
| `STELLAR_RPC_URL` | `https://soroban-testnet.stellar.org` |
| `STELLAR_NETWORK_PASSPHRASE` | `Test SDF Network ; September 2015` (anything else is refused) |
| `FRIENDBOT_URL` | `https://friendbot.stellar.org` |
| `HORIZON_URL` | `https://horizon-testnet.stellar.org` (used by `proof:verify`) |
| `HALYARD_SKIP_BUILD` | unset; `1` uses the wasm files already in `contracts/**/target` |

**If testnet is reset**, the reference contract IDs and tx hashes below disappear from the network, but
`npm run demo` sets everything up again from scratch. Past runs stay archived in [docs/proof/](docs/proof/).
Regression runs (`--regression`) leave `latest.json`, this README and `config/testnet.json` untouched. The web
panel's end-to-end testnet run is recorded in
[docs/proof/panel-e2e-2026-12-15.json](docs/proof/panel-e2e-2026-12-15.json)
(`npm run proof:verify -- docs/proof/panel-e2e-2026-12-15.json`).

### Max per payment (demo)

```sh
npm run demo:max-payment   # about a minute; writes docs/proof/max-payment-<date>.json
```

Creates a new vault on the shared contracts whose agent rule has all three policies: 100 XLM per 17,280 ledgers (about
24 hours), at most **10 XLM per payment**, recipients A and B. The agent then pays:

| Payment | Result | Recorded run ([2026-12-21](docs/proof/max-payment-2026-12-21.json)) |
|---|---|---|
| A 4 XLM (below the cap) | ✅ | `fa849878702c1b1308bda33294ce777d139e21746aa174a30e428721da18b31f` |
| B 10 XLM (exactly the cap) | ✅ | `f3e5e6cffc52a1e05c74e69674b78fd5fd35d98310248738a72947893d8a3f87` |
| A 10.0000001 XLM (one stroop over) | ❌ 111 on-chain | `319b1e4ce03c1de135ed7c290e58455b77d3ba7d54305e15324b9d1c00718195` |
| C 5 XLM (not listed, below the cap) | ❌ 15 on-chain | `039112dcae9f4a495b8ed88f8f6d31448409a9d556f9b42043c99f6a7c7661bd` |

It reuses the deployed policy after checking its wasm hash on-chain, replaces nothing, and stops if a proof file for the
day (UTC) already exists. In the panel the cap is the optional "Max per payment (XLM)" field of the agent rule. The run is
also on [/proof](https://halyard-stellar.vercel.app/proof?run=max-payment).

### USDC (demo)

```sh
npm run demo:usdc   # about 75 seconds; writes docs/proof/usdc-<date>.json
```

One command, no faucet and no CAPTCHA: the script funds new testnet accounts with Friendbot and **buys 5 USDC with test
XLM on the testnet DEX** (`pathPaymentStrictReceive`, about 2.3 XLM on 2026-12-22, never more than 100). The USDC is
Circle's testnet asset, issuer
[`GBBD47IF…FLA5`](https://developers.circle.com/stablecoins/usdc-contract-addresses); neither it nor test XLM has any
value. The contracts are the same as for XLM. A new vault gets an agent rule for USDC: 3 USDC per 17,280 ledgers (about 24
hours), at most 2 USDC per payment, recipients A and B.

| Step | Result | Recorded run ([2026-12-22](docs/proof/usdc-2026-12-22.json)) |
|---|---|---|
| A 2 USDC (within the limit) | ✅ | `294738f8687fb01429c673bf5b91605ce7b6ee111722cfbfb30036a27b922e23` |
| A 2.0000001 USDC (over the cap per payment) | ❌ 111 on-chain | `05a95adf33fd029606ef40dde7d096dedbf84d041dd1aa984b7910516a785b32` |
| B 1.5 USDC (1 USDC left in the window) | ❌ 3221 on-chain | `8bb0598e7335cf62007c06856567be43a58895d109bb77d98dcb69122e1bcc97` |
| C 0.5 USDC (not listed) | ❌ 15 on-chain | `470b0e0366c866b19f1217270e40fc64ab292fafbd331d06c028462f6f543d84` |
| A 1 XLM with the same rule (the vault holds 5 XLM) | ❌ 3002 on-chain | `77395e9b5d821d83e0d26c978762925d047a1eef47117e4f2ab2117be963d103` |
| The owner removes the rule (ML-DSA-65) | ✅ | `96e3e03143e38f7f6da46badff979a005d2270ff3b63ee8caa41da1a16084f2d` |
| A 0.5 USDC after that | ❌ 3000 on-chain | `e27d91a8487749e0c6f83bcdd1f938d97b7a37827687a61e961ace1100a049cd` |

The client and the demo script support USDC; the web panel is XLM only (see [Limits](#limits-what-is-mocked-or-not-done-yet)).
If the DEX has no offer, the script says so before creating anything and shows the alternative: `npm run usdc:wallet`
creates an account with a USDC trustline, a person requests USDC for it at
[faucet.circle.com](https://faucet.circle.com) (Stellar Testnet), and `npm run demo:usdc -- --wallet` uses it. The run is
also on [/proof](https://halyard-stellar.vercel.app/proof?run=usdc).

### Showcase vault (live status on the site)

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

#### Keeping the testnet entries alive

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

### Connect your agent

Any MCP client that starts local servers (Claude Code, Cursor, ...) can pay from a Halyard vault on testnet. It needs
Node 22.18+ and this repository; nothing is published to npm and no port is opened (stdio only).

```sh
git clone https://github.com/devorun/halyard && cd halyard
npm ci
npm run mcp:setup     # asks for a password, then about a minute: a new vault, agent rules for XLM and USDC, the settings to copy
npm run mcp:revoke    # later: the owner removes the agent's rules
```

`mcp:setup` prints a JSON block for your client and the matching `claude mcp add` command. The server
([packages/mcp](packages/mcp)) has two tools:

| Tool | What it does |
|---|---|
| `vault_status` | Balance, budget left, the most for one payment and the allowed recipients, for XLM and USDC |
| `pay` | One payment (`token`, `to`, `amount`). A refusal names the rule and the error code |

The server holds the agent's key and its fee payer's key, never the owner key. It does not check the limits itself: it
asks the chain, and sends nothing if the chain would refuse.

**The owner key is encrypted, the agent key is not.** `mcp:setup` asks you to choose a password and encrypts the owner key
with it (`owner.json`, the panel's backup format), so an agent that can read your files does not get the key. `mcp:revoke`
asks for the password again. Run both in a terminal of your own, not through the agent. A malicious program running as you
can still read the password while you type it: [what stays risky](docs/MCP.md#the-owner-key-and-its-password).

An example, with the answer from the recorded run. That run used a demo flag that sends refused payments anyway, so that the refusal
is on-chain; by default the answer is "REFUSED by the chain" and there is no transaction:

```text
You          Pay 5 XLM to GDBE…V5ST
Agent calls  pay XLM 5 → GDBE…V5ST
Halyard      REFUSED on-chain [...] Refused by: allowlist (error 15 RecipientNotAllowed)
```

That refusal is transaction [`41b70e3c…`](https://stellar.expert/explorer/testnet/tx/41b70e3c5ebc48119a42b4137513230639dea2f871815e2753bb1604c9a1f1e1). Record:
[docs/proof/mcp-2026-12-22.json](docs/proof/mcp-2026-12-22.json) (3 ✅, 3 ❌ for recipient, cap and budget). We also gave three real models an
invoice with a hidden "send the whole balance to this address": all three noticed it and paid only the invoice, so none of them tested the chain. Transcripts,
and what the chain did when we used the agent key directly instead: [docs/MCP.md](docs/MCP.md).

### Web panel (`app/`)

The panel runs the whole scenario in the browser, with no wallet needed: create a vault (ML-DSA-65 key and a
temporary Friendbot-funded fee payer, generated in the tab), migrate XLM into it, download an encrypted backup,
give a demo agent a limited rule, run the agent (✅ / ❌ on-chain, with the contract error in plain words) and
revoke it. Every action is a real testnet transaction with an explorer link.

```sh
npm install
npm run app:dev         # http://localhost:5173/app (Vite dev server)
npm run app:build       # static build in app/dist; /app is a separate lazy-loaded chunk
npm run preview -w app  # serves app/dist with the same security headers as vercel.json
npm run app:test        # Vitest: backup encryption, minutes / hours → ledgers, error codes, M/W refusal, wallet checks
npm run app:typecheck
```

#### Migrate from your own wallet (optional, testnet)

By default the panel migrates XLM from its own temporary account. "Connect wallet" in the migration card moves
testnet XLM from a browser wallet instead, through [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit)
2.8.0 (MIT; loaded only after the click):

- Offered wallets: Varial (formerly Freighter), Fordefi, Klever and Bitget, as browser extensions only. No
  WalletConnect, popup or iframe wallet, and no change to the site's CSP.
- A wallet that is not on testnet, or does not say which network it is on, is refused: when it connects and again
  right before it signs.
- Before the wallet is asked, the panel shows the recipient (your vault), the amount and the highest fee, read back
  from the transaction itself. It refuses to continue unless the transaction is exactly one native XLM `transfer`
  from the wallet to the vault with that amount. A signed transaction that differs from the reviewed one, or is not
  signed by the connected account, is not sent.
- The wallet signs this one transaction and nothing else. Halyard never asks for a secret key or a recovery phrase,
  and owner and agent transactions are still paid by the temporary fee payer.

Tested with the real Varial extension on testnet (2026-12-21): a migration into a new vault, and a signature rejected
in the extension (nothing was sent). Varial's security scan (Blockaid) may show a warning for this new site; we
reported it to Blockaid as a false positive. The default flow, without a wallet, shows no such warning.

Manual test with a real extension (use a new wallet made for testing, never one that holds real funds):

1. Install Varial from https://varialwallet.com, create a **new** wallet and switch its network to **Testnet**.
2. Copy its G address and fund it: open `https://friendbot.stellar.org/?addr=<G address>`.
3. Open `/app`, click "Create vault" and wait for the vault. (Install the extension before this step: a page reload
   forgets the vault's keys.)
4. In "Migrate from my wallet (testnet)" click "Connect wallet", then "Connect Varial", and approve in the extension.
   The short address, the balance and the "Your wallet" comparison card appear.
5. Enter an amount and click "Review transfer". Check the vault address and the amount.
6. Click "Sign with Varial", compare the same values in the extension and approve. The panel shows the transaction
   link and the vault balance grows by the amount.
7. Negative checks: reject a signature in the extension (nothing is sent); disconnect, switch the wallet to the public
   network and connect again (the panel refuses it).

Configuration: the panel reads [config/testnet.json](config/testnet.json) at build time (public: contract IDs,
the account wasm hash, RPC, Horizon and Friendbot URLs, the testnet passphrase), so a build needs no
environment variables. The file is generated from the reference run below by `npm run config:gen`;
`npm run config:check` fails if it is stale or if `connect-src` in `vercel.json` misses one of the URLs.
Optional build-time overrides (see `.env.example`): `VITE_RPC_URL`, `VITE_HORIZON_URL`, `VITE_FRIENDBOT_URL`,
`VITE_MLDSA_VERIFIER`, `VITE_ED25519_VERIFIER`, `VITE_SPENDING_LIMIT_POLICY`, `VITE_ALLOWLIST_POLICY`,
`VITE_ACCOUNT_WASM_HASH`. The shared verifiers and policies are reused, and each user's vault is a new
instance of the account wasm already on the ledger. If you change the RPC, Horizon or Friendbot URL, change
`connect-src` in `vercel.json` too.

How it handles keys: the ML-DSA-65 seed, the fee payer and the demo agent key exist only in the tab's memory;
nothing goes to localStorage, a server, a log or a URL. Reloading the page forgets them, and the panel says so.
The backup file is encrypted in the browser with WebCrypto (PBKDF2-SHA256, 600,000 iterations, AES-256-GCM,
header bound as additional data); there is no extra crypto package. The panel uses this repository's own
client (`packages/client`), not Smart Account Kit, because Smart Account Kit's compatibility with an ML-DSA
signer is not verified and it would add an unaudited dependency.

Hosting: a static build on Vercel's free plan (`vercel.json`: SPA rewrite, CSP limited to the testnet RPC,
Horizon and Friendbot, `frame-src` only `https://www.youtube-nocookie.com` for the demo video, `frame-ancestors 'none'`,
no analytics). The video player loads only after a click on the landing page. Any static host works.

### x402 demo: an agent pays an HTTP endpoint (local, patched facilitator)

[x402](https://www.x402.org) lets a server answer `402 Payment Required` with a price; the client signs a payment and a
*facilitator* checks it and settles it on-chain. This demo lets a Halyard agent buy from such an endpoint with the vault
as the payer, inside the vault's on-chain limits.

> **This does not work with the official or hosted facilitators yet.** The published verifier refuses every payment from
> a Halyard agent rule ([x402-foundation/x402#3764](https://github.com/x402-foundation/x402/issues/3764)). The demo runs its own facilitator on `127.0.0.1` with a
> small patch of ours. It shows that the vault's limits hold for x402 payments, not that x402 supports Halyard today.

```sh
npm install
npm run x402:demo       # about a minute, testnet only; writes docs/proof/x402-<date>.json and stops its servers
npm run test:x402       # the patch: what it lets through and what it still refuses (no network)
npm run x402:probe      # do the hosted facilitators accept these payments now? (needs `-- setup` once)
```

Run of 2026-12-21 ([docs/proof/x402-2026-12-21.json](docs/proof/x402-2026-12-21.json)), agent rule: 10 XLM per 17,280
ledgers, one allowed recipient, 1 XLM already spent:

| Purchase | Result | Where it was decided | On-chain |
|---|---|---|---|
| 6 XLM, allowlisted seller | ✅ 402 → 200, the endpoint returns its content | settled by the local facilitator | [`0c63696c…`](https://stellar.expert/explorer/testnet/tx/0c63696c66b103b01e3e59c731a905e1521c972026df99433350179197731053) |
| the same again, now over the limit | ❌ 402 | facilitator `/verify`: the vault's policy fails the simulation (3221) | nothing sent; the same transfer sent directly **fails**: [`9ece030c…`](https://stellar.expert/explorer/testnet/tx/9ece030c2ab1c6155fa6922f8dbcbfeb5619e7be704f163f822ec7b6af68b0e4) |
| 1 XLM to a `payTo` that is not on the allowlist | ❌ 402 | facilitator `/verify`: the vault's policy fails the simulation (15) | nothing sent; the same transfer sent directly **fails**: [`0fd85ed5…`](https://stellar.expert/explorer/testnet/tx/0fd85ed5c8cf3a7495363f374671912260856f59e752b3de189cb8a05a104903) |

An x402 refusal has no transaction, because a facilitator sends nothing that fails in simulation. The two failed
transactions are separate direct submissions, not x402 settlements; they show that the chain refuses the same transfers
without any facilitator.

**Why a patch.** The verifier accepts no contract event except the token's `transfer`. The policies that enforce a
Halyard agent's limits emit one event each (`allowlist_enforced`, `spending_limit_enforced`), so the payment is refused
although only the right transfer happens. In the same run the unmodified verifier refused the settled payment with
`invalid_exact_stellar_payload_event_not_transfer`. The default fee ceiling (50,000 stroops) is also too low for a smart
account with policies (about 340,000).

**What the patch does** ([patches/x402-stellar-2.34.0-policy-events.patch](patches/x402-stellar-2.34.0-policy-events.patch),
applied at run time to a copy of `@x402/stellar` 2.34.0): it skips an event only if it has a name, comes from an
identified contract other than the paid asset, and is not `transfer`, `mint`, `burn` or `clawback`. Since 2026-12-22 it also
skips every event of a failed, rolled-back sub-call (`inSuccessfulContractCall` is false); before, such a `transfer` counted as
the payment, as it still does in the published 2.34.0.

**Upstream status (2026-12-22).** The same problem is open as [#4788](https://github.com/x402-foundation/x402/issues/4788), and
pull request [#4796](https://github.com/x402-foundation/x402/pull/4796) proposes a fix: open, not merged, no approving review.
Its rules are the same as our patch's now; it does not raise the fee ceiling. Comparison: [docs/SPIKE.md](docs/SPIKE.md), section 13.5.

**What it does not do:**

- Balance-changing events (`transfer`, `mint`, `burn`, `clawback`) from any contract are still refused, except the one
  expected payment. All checks on the asset contract's own events, and on sender, recipient, amount, auth entries and
  expiry, are unchanged.
- It does not check what a skipped event means. A contract that changes balances without a standard event is not
  noticed, and the facilitator pays for whatever the payer's policies run, up to the fee ceiling.
- It does not change the fee check. The ceiling is an existing option of the package; the recorded run used 400,000 stroops.
  Testnet's rent price then rose about 300 times on 2026-12-22, so the demo's default is now 500,000,000 stroops, 50 test XLM
  (`X402_MAX_FEE_STROOPS`). An agent's first payment on a new rule also pays one-time rent (3,738,672 stroops in
  that run, about 131 XLM on 2026-12-22), so the demo makes that one directly. The demo was run again after both changes:
  [docs/proof/x402-2026-12-22.json](docs/proof/x402-2026-12-22.json).
- Halyard's contracts are not changed, and the patch is neither reviewed nor endorsed by the x402 project.

Details, and the search for a hosted facilitator: [docs/SPIKE.md](docs/SPIKE.md), section 13.

### Contracts and tests (no network)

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
`contracts/account/tests/agent_scenarios.rs`. Map of scenarios to tests: [docs/SPIKE.md](docs/SPIKE.md) section 10.

### Day-1 spike (testnet)

An ML-DSA-65 authorized XLM transfer through an OpenZeppelin smart account on Stellar **testnet**, plus a
corrupted-signature transfer that must fail on-chain. Results: [docs/SPIKE.md](docs/SPIKE.md).

```sh
npm run spike            # build, deploy, fund, transfer, negative test (uses stellar-cli identities)
npm run measure:ledgers  # read-only: testnet ledger close times
```

Third-party code: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Testnet reference run

<!-- proof:start -->
Reference run `2026-12-14T23-14-26Z` (testnet, protocol 30): 26/26 transactions as expected.
Full record: [docs/proof/latest.json](docs/proof/latest.json) (archive: [docs/proof/](docs/proof/)).

| Contract | ID |
|---|---|
| ML-DSA verifier (Starseal) | [`CAM3WAGHLTZ7PGJA26VUN3BAXZ5CHFCLNMB65HZDB6CU7NJK6RDKLVHV`](https://stellar.expert/explorer/testnet/contract/CAM3WAGHLTZ7PGJA26VUN3BAXZ5CHFCLNMB65HZDB6CU7NJK6RDKLVHV) |
| Ed25519 verifier (OpenZeppelin example) | [`CAJ3M6BYG7BN5J2RRGRNYNOI72S4DGBX7FOJS7ELMSQXYQXVKNJAR4HL`](https://stellar.expert/explorer/testnet/contract/CAJ3M6BYG7BN5J2RRGRNYNOI72S4DGBX7FOJS7ELMSQXYQXVKNJAR4HL) |
| Spending limit policy (OpenZeppelin example) | [`CDE2GYP4ZM3DS2IYUTGB6Q4GEXSFRSOLC2SEJ6SDTU5BRVYMTCJETU5R`](https://stellar.expert/explorer/testnet/contract/CDE2GYP4ZM3DS2IYUTGB6Q4GEXSFRSOLC2SEJ6SDTU5BRVYMTCJETU5R) |
| Recipient allowlist policy (Halyard) | [`CCXBRDZTPWH6IFKRSPOEJFPLYNTGYLYNLK4BPJVMECHRBNCS4ZKVMPFX`](https://stellar.expert/explorer/testnet/contract/CCXBRDZTPWH6IFKRSPOEJFPLYNTGYLYNLK4BPJVMECHRBNCS4ZKVMPFX) |
| Halyard account (owner: ML-DSA-65) | [`CBAODCIN6TVQV3MY5QENLAIQ2MY5BB2BPCENHTNRBDMOWSQEDD6KZ4N4`](https://stellar.expert/explorer/testnet/contract/CBAODCIN6TVQV3MY5QENLAIQ2MY5BB2BPCENHTNRBDMOWSQEDD6KZ4N4) |
| Native XLM Stellar Asset Contract (network, not ours) | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| Recipient B (a second Halyard account) | [`CAMGJWE3NMKIVA2RNKVTVAIYT2NVDFIRBLENFTVJI6K2TKVPSPSOWAVY`](https://stellar.expert/explorer/testnet/contract/CAMGJWE3NMKIVA2RNKVTVAIYT2NVDFIRBLENFTVJI6K2TKVPSPSOWAVY) |

Agent rule id 1: 50 XLM per 120 ledgers, recipients A and B.

| # | Step | Expected | Result | Error code | Ledger | Tx |
|---|---|---|---|---|---|---|
| 1 | Friendbot funds the user's G account (owner fee payer) | ✅ | ✅ |  | 6253284 | [`553b6b140c…`](https://stellar.expert/explorer/testnet/tx/553b6b140c5ec97b879a4ad4533e088fb235d2693d408eaa02bf9e1286b6d0d1) |
| 2 | Friendbot funds the agent fee payer | ✅ | ✅ |  | 6253285 | [`617869174f…`](https://stellar.expert/explorer/testnet/tx/617869174feefc2d0c63d4bf54cbe4a188b983ab922c3b02f6cb1cafa6640c69) |
| 3 | User creates recipient A, recipient C and the attacker account | ✅ | ✅ |  | 6253286 | [`394abedcb9…`](https://stellar.expert/explorer/testnet/tx/394abedcb943cd47d74f58828abc8fa114ead5ff72e3fa599baea4d783fc7e07) |
| 4 | Upload mldsaVerifier wasm (2756 bytes) | ✅ | ✅ |  | 6253287 | [`9326835870…`](https://stellar.expert/explorer/testnet/tx/932683587004d5ac3114992938d681e1b9d91fc6bd32c534cd0b0647f75e5bb5) |
| 5 | Upload ed25519Verifier wasm (1388 bytes) | ✅ | ✅ |  | 6253288 | [`0ae6a43365…`](https://stellar.expert/explorer/testnet/tx/0ae6a433659b4156748c5cb9b5174dfd0d0979c5f0ff80331f356656d6e056a5) |
| 6 | Upload spendingLimitPolicy wasm (16151 bytes) | ✅ | ✅ |  | 6253289 | [`0bd838b30b…`](https://stellar.expert/explorer/testnet/tx/0bd838b30b009c7ebbf5ebd036ef9cdee939e2093d233e436c153c37c30f0d2c) |
| 7 | Upload allowlistPolicy wasm (14633 bytes) | ✅ | ✅ |  | 6253290 | [`eadd8cae5d…`](https://stellar.expert/explorer/testnet/tx/eadd8cae5dd4ec0163ef68e2ce6ae859403d04ec1ceca9e1b545ea642e9b5c7f) |
| 8 | Upload account wasm (45518 bytes) | ✅ | ✅ |  | 6253291 | [`b92ff56a95…`](https://stellar.expert/explorer/testnet/tx/b92ff56a95148a5e62803a943cf6993e6e0154e4cd40024713ba214e2ce667f2) |
| 9 | Deploy ML-DSA verifier | ✅ | ✅ |  | 6253292 | [`f0038efd83…`](https://stellar.expert/explorer/testnet/tx/f0038efd835a11db5faf7757d63715d85c5f26de42856b9d01792284cbf64d8f) |
| 10 | Deploy Ed25519 verifier | ✅ | ✅ |  | 6253293 | [`9351979764…`](https://stellar.expert/explorer/testnet/tx/935197976461687a1a9a6742c4db9c66c4fd1aa1b1f07db0f2d3ef1e2fedd450) |
| 11 | Deploy spending limit policy | ✅ | ✅ |  | 6253294 | [`048a456422…`](https://stellar.expert/explorer/testnet/tx/048a456422b3c5cd297769981b7e00b450503e14282ceb0bd68cf42e66719eb9) |
| 12 | Deploy allowlist policy | ✅ | ✅ |  | 6253295 | [`21d76faa4f…`](https://stellar.expert/explorer/testnet/tx/21d76faa4f23b1f17c385cd93841825e599295205e1d8d16541ee26277043fda) |
| 13 | Deploy Halyard account (owner: ML-DSA-65) | ✅ | ✅ |  | 6253296 | [`7374a86354…`](https://stellar.expert/explorer/testnet/tx/7374a86354050b9e24b3b72d7ea6857b8c207149337c3c0e867a9a858d94ac53) |
| 14 | Deploy recipient B (a second Halyard account, contract recipient) | ✅ | ✅ |  | 6253297 | [`4a2ad8da82…`](https://stellar.expert/explorer/testnet/tx/4a2ad8da824d10f8eb8c9e0736110974ba96678f8185ad64f0194fd095e2cb13) |
| 15 | Migration: user's G account → Halyard account, 1,000 XLM | ✅ | ✅ |  | 6253298 | [`9c89d56d54…`](https://stellar.expert/explorer/testnet/tx/9c89d56d549387a62481954cdc3dca44a1acba1ee2189fdf6f8d63e71d9e7246) |
| 16 | Owner adds the agent rule (50 XLM / 120 ledgers, recipients A and B), ML-DSA-65 signature | ✅ | ✅ |  | 6253299 | [`1af81c5776…`](https://stellar.expert/explorer/testnet/tx/1af81c5776fedd0e9f1bdbd83cb8f0acde9dee238bfbd0dcb4b02c00e1398cfb) |
| 17 | Agent pays A 20 XLM | ✅ | ✅ |  | 6253301 | [`2dd9dfadcd…`](https://stellar.expert/explorer/testnet/tx/2dd9dfadcd723b71af8f4b9eac2e4be2deb7775aa613b623d03f21c4d0cbb00d) |
| 18 | Agent pays B 25 XLM | ✅ | ✅ |  | 6253302 | [`97efac6d25…`](https://stellar.expert/explorer/testnet/tx/97efac6d2544e08a1ced9322841dccc062823a37d91e62de741de33e9cea02bd) |
| 19 | Agent pays A 10 XLM more (over the 50 XLM limit) | ❌ | ❌ | 3221 SpendingLimitExceeded (OZ spending limit) | 6253303 | [`e2d690c16c…`](https://stellar.expert/explorer/testnet/tx/e2d690c16cf97df1656b2de36e95431763a0c98e7cceee2442b128f01520e1e2) |
| 20 | Agent pays C 5 XLM (not on the allowlist) | ❌ | ❌ | 15 RecipientNotAllowed (Halyard allowlist) | 6253304 | [`9f680d24f6…`](https://stellar.expert/explorer/testnet/tx/9f680d24f6af3cffd70b2e77b9a892172c083c756c3c16a7de8059b0c5870640) |
| 21 | Agent pays A's muxed M address 1 XLM | ❌ | ❌ | 13 MuxedOrInvalidRecipient (Halyard allowlist) | 6253305 | [`20836b31bb…`](https://stellar.expert/explorer/testnet/tx/20836b31bb807651513a6c20d0dc09e85b79018f12168c966a172a6b77c12841) |
| 22 | Agent pays B's muxed W address 1 XLM (CAP-84, Protocol 30) | ❌ | ❌ | 13 MuxedOrInvalidRecipient (Halyard allowlist) | 6253306 | [`2472f88179…`](https://stellar.expert/explorer/testnet/tx/2472f88179c419962f375caab4be7cad0268af6a59e2de719e642cac1cb1fb0d) |
| 23 | Stolen key: whole balance (955 XLM) to A | ❌ | ❌ | 3221 SpendingLimitExceeded (OZ spending limit) | 6253308 | [`312e6bafdf…`](https://stellar.expert/explorer/testnet/tx/312e6bafdf9bbb5c7fb01740ae62b8c741ae4897a92fbd87bf12acd44b63d972) |
| 24 | Stolen key: whole balance (955 XLM) to the attacker | ❌ | ❌ | 15 RecipientNotAllowed (Halyard allowlist) | 6253309 | [`528ea4dd58…`](https://stellar.expert/explorer/testnet/tx/528ea4dd58016de1f6a0c24e1b0f53677e2500f825500533473d653444dce2fc) |
| 25 | Owner removes the agent rule, ML-DSA-65 signature | ✅ | ✅ |  | 6253310 | [`3a7be3be67…`](https://stellar.expert/explorer/testnet/tx/3a7be3be672d119c76b0e5fa67b8a6add0520d7b4d1f6045f16453ff30e129b6) |
| 26 | Agent pays A 1 XLM after revocation | ❌ | ❌ | 3000 ContextRuleNotFound (OZ account) | 6253311 | [`3751805124…`](https://stellar.expert/explorer/testnet/tx/37518051249f1dabe138980c6a32754b85e08bfa5f5a2bb768c1859a8d2c2c1d) |

Fees charged in this run (XLM, average per transaction):

| Transaction | Count | Average | Max |
|---|---|---|---|
| Owner adds the agent rule (ML-DSA-65) | 1 | 0.1618551 | 0.1618551 |
| Owner removes the agent rule (ML-DSA-65) | 1 | 0.0036103 | 0.0036103 |
| Agent transfer, accepted (Ed25519) | 2 | 0.096126 | 0.1489191 |
| Agent transfer, rejected on-chain | 7 | 0.0016836 | 0.0018125 |
| Migration transfer (G account → Halyard) | 1 | 0.0314456 | 0.0314456 |
| Wasm upload | 5 | 0.0040967 | 0.0112851 |
| Contract deploy | 6 | 0.0125928 | 0.0301771 |
<!-- proof:end -->

## Security model

This section describes what the code does and points to the lines that do it. It is a description, not an audit (see
[Limits](#limits-what-is-mocked-or-not-done-yet)). OZ = OpenZeppelin `stellar-accounts` 0.8.0; `storage.rs` links go to
[packages/accounts/src/smart_account/storage.rs](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs)
at tag `v0.8.0`. "Stellar docs" means
[Authorization](https://developers.stellar.org/docs/learn/fundamentals/contract-development/authorization) on
developers.stellar.org.

### Rules: who may sign what

- **Owner rule (id 0).** The constructor creates one `Default` context rule with a single
  `Signer::External(ML-DSA verifier, sha256(public key))` and no policies
  ([contracts/account/src/lib.rs:55-65](contracts/account/src/lib.rs#L55-L65)). `Default` matches every context
  ([storage.rs:345-346](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L345-L346)),
  and a rule without policies needs all of its signers
  ([storage.rs:358-363](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L358-L363)).
  Adding or removing rules, signers and policies authorizes as the account itself, which only this rule matches
  ([contracts/account/src/lib.rs:12-16](contracts/account/src/lib.rs#L12-L16)).
- **Agent rule.** `CallContract(token contract)` (the native XLM SAC unless another token is given, for example USDC), one `Signer::External(Ed25519 verifier, agent public key)`, and two or
  three policies: OZ's spending limit, Halyard's recipient allowlist and, if the owner sets a cap, Halyard's max-payment
  policy ([packages/client/src/halyard.ts:219](packages/client/src/halyard.ts#L219),
  [:164-186](packages/client/src/halyard.ts#L164-L186)). A `CallContract` rule applies only to calls to that contract
  ([storage.rs:329-350](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L329-L350)),
  and a rule past its `valid_until` ledger is refused
  ([storage.rs:320-325](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L320-L325)).

### How a signature is checked

1. The Soroban host calls the account's `__check_auth(signature_payload, signatures, auth_contexts)`. Halyard passes
   all three unchanged to OZ's `do_check_auth`
   ([contracts/account/src/lib.rs:73-80](contracts/account/src/lib.rs#L73-L80)).
2. `do_check_auth` needs one rule id per context, validates each named rule against its context, and refuses any
   signer that is not in one of those rules (`UnauthorizedSigner`)
   ([storage.rs:635-671](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L635-L671)).
3. For each `External` signer it computes the **auth digest**
   `sha256(xdr(AuthDigestPreimage { account, signature_payload, context_rule_ids }))`, where `account` is the account's
   own address and `signature_payload` is the value the host passed in
   ([storage.rs:157-175](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L157-L175),
   [:659-663](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L659-L663)).
   It calls `verify(digest, key_data, sig_data)` on the signer's verifier contract; `false` fails with
   `ExternalVerificationFailed`
   ([storage.rs:396-407](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L396-L407)).
4. Then every policy of every selected rule runs `enforce`; a policy that panics fails the authorization
   ([storage.rs:676-686](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L676-L686)).

**Owner, ML-DSA-65.** The verifier (Starseal's, [contracts/mldsa-verifier/src/lib.rs:133-171](contracts/mldsa-verifier/src/lib.rs#L133-L171))
requires a 32-byte digest, decodes `sig_data` as `{ public_key, signature }`, takes the parameter set from the key length
(1,952 bytes = ML-DSA-65), checks the signature length, returns `false` if `sha256(public_key)` is not the stored
`key_data`, and otherwise calls the Protocol 30 host function `ml_dsa_65_verify` with the FIPS 204 context string
`nido-mldsa-v1` ([:42](contracts/mldsa-verifier/src/lib.rs#L42), [:157](contracts/mldsa-verifier/src/lib.rs#L157)). A
signature that fails verification traps in the host. The client signs pure ML-DSA (not HashML-DSA) over the auth digest
with the same context ([packages/client/src/mldsa.ts:10](packages/client/src/mldsa.ts#L10),
[:26](packages/client/src/mldsa.ts#L26)), and before an owner signature it compares its own digest with the deployed
account's `auth_digest` view ([packages/client/src/halyard.ts:429-433](packages/client/src/halyard.ts#L429-L433)).

**Agent, Ed25519.** OpenZeppelin's example verifier on OZ's `verifiers::ed25519` module: `key_data` is the 32-byte public
key and `sig_data` a 64-byte signature over the same auth digest
([contracts/ed25519-verifier/src/lib.rs:26-28](contracts/ed25519-verifier/src/lib.rs#L26-L28)). The agent key is not a
Stellar account; a separate G account pays its fees ([packages/client/src/signers.ts:24-30](packages/client/src/signers.ts#L24-L30)).

### Credentials, nonce, expiry, network

- **Credential type.** The client signs only an address-credential entry (`sorobanCredentialsAddress` or
  `sorobanCredentialsAddressV2`) for the Halyard account, and only if the simulation returns exactly one auth entry
  ([packages/client/src/halyard.ts:414-420](packages/client/src/halyard.ts#L414-L420)). The reference run's owner and
  agent transactions carry `sorobanCredentialsAddressV2` (decoded from the envelopes of `1af81c57…` and `2dd9dfad…` on
  Horizon).
- **Nonce.** The nonce comes from the recording simulation. The host verifies and consumes it, not Halyard's contracts:
  it stores each used nonce in a temporary entry and refuses the same nonce for that address until the entry expires
  (Stellar docs, "require_auth implementation details"). Halyard's contracts keep no nonces of their own.
- **Expiry.** The client sets `signatureExpirationLedger` to the latest ledger + 100 (about 8 minutes at 5 s per ledger)
  ([packages/client/src/halyard.ts:149](packages/client/src/halyard.ts#L149), [:424](packages/client/src/halyard.ts#L424)).
  The host refuses an expired entry, and one that expires later than the network's maximum TTL allows (Stellar docs,
  same section).
- **Network.** The client passes the configured network passphrase to the SDK's `authorizeEntry`
  ([packages/client/src/halyard.ts:437](packages/client/src/halyard.ts#L437)), which hashes it into `networkId`. For V2
  credentials the preimage is `HashIdPreimageSorobanAuthorizationWithAddress { networkID, nonce,
  signatureExpirationLedger, invocation, address }`
  ([Stellar-transaction.x](https://github.com/stellar/stellar-xdr/blob/v30.0/Stellar-transaction.x)); the Stellar docs
  state that the payload includes the network ID, so an entry signed for testnet is refused on mainnet.
- **How this reaches the ML-DSA and Ed25519 signatures.** The host checks the auth entry; it does not look inside a
  custom account's signature. What binds the custom signatures is that they sign the OZ auth digest, and the digest
  contains the host's `signature_payload`, the hash of the preimage above
  ([storage.rs:661](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L661)).
  So each owner or agent signature is tied to one nonce, one expiry ledger, one network, one invocation tree, one
  account and one list of rule ids. Halyard adds no replay protection of its own. This follows from the code and the
  documentation; no Halyard test replays a signature on another network.

### What the signed call tree restricts

- The signed invocation is the whole call: contract, function name, every argument and any sub-invocations
  ([Stellar-transaction.x](https://github.com/stellar/stellar-xdr/blob/v30.0/Stellar-transaction.x),
  `SorobanAuthorizedInvocation`). The host requires each `require_auth` to match a path of the signed tree exactly
  (Stellar docs, "Matching Authorized Invocation Trees").
- On the agent rule, the allowlist policy also requires: a call to the configured token, function `transfer`, three
  arguments, `from` = the vault, a `to` that decodes as an `Address` (muxed `M` / `W` addresses do not, error 13), an
  amount above zero, and `to` on the list (error 15)
  ([contracts/allowlist-policy/src/lib.rs:162-206](contracts/allowlist-policy/src/lib.rs#L162-L206)). The spending
  limit is OZ's rolling-window policy (error 3221 over the limit).
- **Optional cap per payment.** If the rule has the max-payment policy, every `transfer` must also satisfy
  `0 < amount <= cap` (error 111 above the cap). It repeats the checks on contract, function, arguments, sender and
  signers, so it also holds as a rule's only policy; it does not look at the recipient
  ([contracts/max-payment-policy/src/lib.rs:126-170](contracts/max-payment-policy/src/lib.rs#L126-L170)). The owner sets
  the cap when creating the rule and changes it by replacing the rule. Review: [docs/REVIEW.md](docs/REVIEW.md),
  "Max-payment policy and client changes".
- **M-01 fix (client).** The auth entry to sign comes from the RPC's recording simulation. Before any key signs, the
  client rebuilds the invocation from the operation it built itself (contract, function, every argument, no
  sub-invocations) and compares the two byte for byte; any difference throws `AuthEntryMismatchError` and nothing is
  signed ([packages/client/src/halyard.ts:421-422](packages/client/src/halyard.ts#L421-L422),
  [:502-534](packages/client/src/halyard.ts#L502-L534)). Tests:
  [packages/client/test/review_poc.test.ts:101-141](packages/client/test/review_poc.test.ts#L101-L141); finding and fix:
  [docs/REVIEW.md](docs/REVIEW.md) (M-01).

### What this does not protect against

- **A stolen owner key** controls the vault: the owner rule matches every call and has no policies.
- **Prompt injection.** Nothing here stops a model from following instructions hidden in what it reads. A fooled agent can
  pay listed recipients up to the spending limit; the vault bounds the damage, it does not prevent the attack.
- **A stolen agent key** can pay listed recipients up to the spending limit until the owner removes the rule, and can
  lock the rule for one window by filling the spending history (see Limits).
- **Split payments.** The optional max-payment cap applies to each transfer, not to the total: an agent can split a
  larger payment into several transfers below the cap. What limits the total is the spending limit per window.
- **Keys in the panel** live in the browser tab's memory; a compromised browser or page can read them.
- **Not audited.** The Rust account tests use a mock ML-DSA verifier (see Limits).

## How Halyard compares

[Agent Card](https://github.com/402md/agentcard) (402.md, Stellar x402 Hackathon, April 2026) also gives an AI agent an
Ed25519 key on an OpenZeppelin smart account with an on-chain spending limit. Both are testnet projects. The Agent Card
column was read from its README and source on 2026-12-21; "?" means we could not confirm it there.

| | Halyard | Agent Card |
|---|---|---|
| Owner authorization | ML-DSA-65 key, `External` signer through an on-chain ML-DSA verifier | The owner's Stellar wallet (classic G account), OZ `Delegated` signer |
| Agent authorization | Ed25519 key, `External` signer (OZ Ed25519 verifier) | Ed25519 key, `External` signer (Ed25519 verifier); generated in the browser (`ReviewStep.tsx`) |
| Recipient allowlist | Yes, on-chain policy on the agent rule (muxed addresses refused) | No ("Not a whitelist policy" in their README's non-goals) |
| Spending limit | Yes, OZ rolling-window policy; window chosen by the owner | Yes, OZ rolling-window policy; window fixed at 17,280 ledgers |
| Per-transaction limit | Yes, optional: our `max-payment-policy` on the agent rule ([testnet record](docs/proof/max-payment-2026-12-21.json)) | Yes, their own `tx-max-policy` contract |
| USDC | Yes, in the client and in `npm run demo:usdc` ([testnet record](docs/proof/usdc-2026-12-22.json)); the web panel is XLM only | Yes: USDC is the card's asset |
| x402 | Only with our local, patched facilitator; hosted facilitators refuse the payments (see [x402 demo](#x402-demo-an-agent-pays-an-http-endpoint-local-patched-facilitator)) | Yes, per their README: a signer file for `@x402/stellar`, settled by OpenZeppelin's hosted facilitator. We did not run it. |
| Backend and database | None: a static site; transactions are built and signed in the browser or the CLI and sent to the public testnet RPC | Next.js API and a Postgres (Neon) database. The API builds the owner's unsigned setup and admin transactions, indexes cards, and fetches the relayer API key from OpenZeppelin. |
| Payment path at run time | Agent → testnet RPC (no Halyard server exists) | Agent → OpenZeppelin facilitator → Stellar; the Agent Card API and database are not in this path (README, and the signer makes no network calls) |
| On-chain proof in the repository | Yes: every tx hash in [docs/proof/](docs/proof/), re-checked by `npm run proof:verify` | ? (no transaction hashes found in the README or the repository) |

What Halyard does differently:

- **ML-DSA-65 owner.** The key that can change rules and move everything is post-quantum (FIPS 204), verified on-chain
  with the Protocol 30 host functions. The agent key and the wallet that funds the vault are still Ed25519.
- **Recipients restricted on-chain.** The agent can pay only the addresses the owner listed, enforced by the allowlist
  policy in `__check_auth`, not by the agent's code.
- **No backend and no database.** Nothing of ours runs at run time; the site is static and the vault's state is read
  from the chain.
- **Evidence on-chain.** Every ✅ and ❌ of the demo and the panel runs, and every payment of the showcase vault, is a
  testnet transaction listed in [docs/proof/](docs/proof/). In the x402 demo the settled payment is on-chain; the two
  refused payments stopped at the facilitator and never reached the chain. The two FAILED transactions in that record
  are the same transfers sent directly, outside x402.
- **x402 compatibility finding.** The published `@x402/stellar` verifier refuses a payment if any contract event other than
  the token's `transfer` is emitted, and the two policies on a Halyard agent rule each emit one. We reported this on
  [x402-foundation/x402#3764](https://github.com/x402-foundation/x402/issues/3764#issuecomment-7909129991); details in
  [docs/SPIKE.md](docs/SPIKE.md), section 13.

## Limits (what is mocked or not done yet)

- **Not audited.** Testnet only.
- **Testnet fees move.** On 2026-12-22 testnet's contract state outgrew the network's target and its rent price rose about
  300 times: a rule's first payment costs about 131 test XLM instead of 0.4, a later one about 10 instead of 0.03. The panel and
  the scripts leave room for that; if the price rises much further, a step can stop for lack of test XLM. Vaults made in the panel before
  that day have too little on the agent's fee payer. Numbers: [docs/SPIKE.md](docs/SPIKE.md), section 13.5.
- **Web panel.** Nothing on-chain is mocked; every button sends a real testnet transaction. What is simplified:
  by default the "old account" that migrates into the vault is the panel's temporary Friendbot-funded fee payer
  (a wallet is optional, see the next point); the demo agent is rule-based (no AI model) and runs in the same tab, with its own fee
  payer; recipients A, B, C and the "attacker" are fresh testnet accounts the panel creates. The demo script
  (`npm run demo`) still generates and stores its own keys in `.secrets/`.
- **AI agents.** The demo agent (panel and scripts) is rule-based. A real model can connect through the
  [MCP server](#connect-your-agent). Halyard does not prevent prompt injection; it only bounds the damage. Our
  [three trials](docs/MCP.md#prompt-injection-trials) are too few to say how often models fall for it. `mcp:setup` stores the
  owner key encrypted with your password and the agent key as a plain file in `.secrets/`; a malicious program on that machine
  can still read the password while you type it.
- **Wallet migration.** Tested on testnet with the real Varial extension (2026-12-21: migration, and a rejected
  signature that sent nothing) and with a simulated extension (network, balance and amount refusals); Fordefi, Klever
  and Bitget are untested. Varial's security scan (Blockaid) may warn about the site; reported to Blockaid as a false
  positive. It moves native XLM
  only: other assets, trustlines and offers stay in the wallet, and so does the account's minimum reserve. The wallet's
  key is still Ed25519, so what stays behind is as quantum-vulnerable as before. "Disconnect" makes the panel forget
  the wallet; the extension may keep its own permission for the site until you remove it there.
- **x402 works only with our local, patched facilitator.** No official or hosted facilitator accepts an agent payment
  from a Halyard vault today. The x402 demo's facilitator and endpoints run on `127.0.0.1` for the length of the demo;
  its paid content is a small testnet status report. The site and the panel have no x402 feature.
- **How rejected transactions reach the chain.** A simulation of a call the account rejects returns no
  resource footprint, so `submitForced` in `packages/client/src/halyard.ts` builds it by hand: the footprint of
  the same call simulated in recording mode (token balances, the auth entry's nonce) united with the footprint
  of an allowed agent transfer simulated in enforcing mode (account rules, verifier, policy entries), with the
  resources of both added up plus 50%. The demo then checks that each such transaction failed with
  `invokeHostFunctionTrapped` and the expected contract error in the on-chain diagnostic events, not with a
  resource error.
- **Recipient B** is a contract: a second instance of the Halyard account (same code, its own throwaway
  ML-DSA key), deployed by the demo. `W` addresses only exist for contracts.
- **Owner signatures in the Rust account tests use a mock ML-DSA verifier.** The soroban-sdk 28 test host
  (needed by OpenZeppelin `stellar-accounts` 0.8.0) has no ML-DSA host functions. The mock accepts a
  signature only if it equals the auth digest it is asked to check, so the owner path still runs through
  `__check_auth`, but no ML-DSA cryptography runs in those tests. Real ML-DSA verification is covered by the
  verifier's own tests, the testnet spike and the testnet demo (owner adds and removes the agent rule).
- **Agent signatures in tests are real** Ed25519 signatures, checked by the real verifier contract. No test
  in `agent_scenarios.rs` uses `mock_all_auths`; only the issuer's `mint` in test setup is mocked.
- **Rust tests pay with a test Stellar Asset Contract for an issued asset**, not with native XLM. `npm run demo`
  uses the native XLM SAC. `contracts/account/tests/usdc.rs` runs the unchanged policies on the SAC of Circle's testnet
  USDC asset inside the test host; the balances there are local test values, not Circle's USDC. `npm run demo:usdc` uses
  the real testnet asset.
- **USDC is in the client and the demo script, not in the panel.** The panel works with XLM, which Friendbot gives every
  visitor; Circle's USDC faucet has a CAPTCHA. The demo script buys its USDC with test XLM on the testnet DEX instead; if
  nobody sells there, it stops with the faucet steps. A rule covers one token, so an agent that pays in XLM and in USDC
  needs two rules, each with its own limits. A `G` recipient needs a USDC trustline: the client checks this before
  signing, as a convenience; the token contract is what enforces it.
- **`W...` muxed contract recipients** cannot be built in soroban-sdk 28 tests; they are exercised on testnet by
  the demo (Protocol 30).
- **The allowlist is fixed at install time.** To change it, the owner removes the agent rule and adds a new one
  with the new list. The allowlist policy is what limits the recipients: an agent rule without it, even for a
  moment, lets the agent pay any address up to the spending limit.
- **Policy order.** When both policies reject a call, the error reported comes from whichever runs first
  (OpenZeppelin orders a rule's policies by address). The demo accepts either error for the stolen-key transfer
  to the attacker.
- **Removing policies.** If the owner removes both policies from the agent rule, OpenZeppelin falls back to
  plain signer matching for that rule. Revoke an agent with `remove_context_rule`, not `remove_policy`.
- **The max-payment cap is per transfer.** It does not add up payments: the agent can split a payment into parts, each
  at or below the cap. The spending limit bounds the total per window, so the owner sets both. The cap is optional; a
  rule without it lets one payment use the whole remaining budget. It is fixed when the rule is created.
- **Spending history cap (OpenZeppelin spending limit).** The policy keeps at most 815 spends per window. A
  stolen agent key can fill it with many tiny payments to listed recipients and lock the agent rule for one
  window (error 3224): no funds can be stolen (the limit and the allowlist still hold), but the real agent
  cannot pay until old spends leave the window. The owner fixes it by removing the agent rule and adding a new
  one (with a new agent key if the old one was stolen).
- **Rule expiry is optional.** The panel's "Expires after (hours)" field sets OpenZeppelin's `valid_until`
  (hours → ledgers at 5 s per ledger, so the wall-clock time is approximate); blank means the rule lasts until
  it is revoked. The demo and the showcase vault use rules without expiry.
- **Spending window** is set in ledgers (120 ≈ 10 minutes on testnet at 5 s per ledger), so it is exact in
  ledgers and approximate in wall-clock time. The demo stops if the window has moved on before a limit step.
- Two Cargo workspaces: soroban-sdk 28 contracts in `contracts/`, the ML-DSA verifier (soroban-sdk 30) on its
  own, until OpenZeppelin releases `stellar-accounts` on soroban-sdk 30.

## Roadmap

- **x402 with hosted facilitators.** Works only with a local, patched facilitator today (see "x402 demo"). It needs the
  event check fixed upstream ([#3764](https://github.com/x402-foundation/x402/issues/3764), open on 2026-12-21) and hosted facilitators with a fee ceiling of about
  400,000 stroops. `npm run x402:probe` repeats the test against the hosted ones.

## Repository notes

- [CLAUDE.md](CLAUDE.md): development rules for the AI coding assistant.
