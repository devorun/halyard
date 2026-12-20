# Halyard independent code and security review

Date: 2026-12-20. Commit reviewed: `7c630e0` (`main`). Testnet only. Not audited: this is an internal review
by a session that did not write the code, not a professional audit.

Method: code first (contracts, `packages/client`, `app/`, `scripts/`, repo), findings written down, and only then
compared with the claims in `README.md`, `docs/SPIKE.md` and the design notes. The vendored code was diffed against
its sources: Starseal at `55f5a15` and OpenZeppelin `stellar-contracts` tag `v0.8.0`. OpenZeppelin's
`stellar-accounts` 0.8.0 source (`do_check_auth`, `spending_limit`) was read from the cargo registry. Every
verified finding has a proof-of-concept test that passes against the current code; the PoCs touch no network.

## Summary

| ID | Title | Severity | Status |
|---|---|---|---|
| M-01 | Client signs the invocation the RPC returns, not the one it built | Medium | Verified (PoC) |
| L-01 | `submitForced` sends the transfer even when the enforcing simulation accepts it | Low | Verified (PoC) |
| L-02 | Documented "remove and re-add the allowlist" step lets the agent pay anyone up to the limit | Low | Verified (PoC) |
| L-03 | `rules()` stops at id 64: active rules with higher ids are not shown | Low | Verified (PoC) |
| L-04 | `xlm()` accepts `-0.5` as +0.5 XLM and hex / binary integers | Low | Verified (PoC) |
| L-05 | 815 tiny transfers fill the spending history and lock the agent rule for a window | Low | Verified (PoC) |
| I-01 | Backup import has no upper bound on PBKDF2 iterations | Info | Verified (code) |
| I-02 | Keys stay in JavaScript memory for the life of the tab | Info | Verified (code) |
| I-03 | Agent rules never expire (`valid_until` is always `None`) | Info | Verified (code) |
| I-04 | TTL: spending-limit entries get no TTL extension at install; shared contracts depend on TTL | Info | Verified (code) |
| I-05 | README calls `/` and `/proof` placeholders | Info | Verified (doc) |
| I-06 | Two clippy warnings in test code | Info | Verified (tool) |

No Critical or High findings. Nothing found lets the agent key reach owner operations, exceed the limit, pay an
unlisted or muxed recipient while both policies are installed, or call any token function but `transfer`.

## What is done well

- **Authorization is OpenZeppelin's.** `contracts/account` is 30 lines of glue over `do_check_auth`; the agent
  signature covers OZ 0.8.0's digest, which binds the account address and the chosen rule ids.
- **Vendored code is unchanged.** `contracts/mldsa-verifier/src/lib.rs` and `src/test.rs` are byte-identical to
  Starseal `55f5a15`; `tests/vectors.rs` differs only in the vector path; both vector files are identical. The
  Ed25519 verifier and spending-limit contracts differ from OZ `v0.8.0` examples only in names, `#![no_std]` and
  re-exports (diffed without comments).
- **The allowlist policy is stricter than its reference.** OZ's `recipient_guard` only needs one authenticated
  signer; Halyard's requires every rule signer, rejects muxed `M` / `W` recipients by type, checks
  `from == smart account`, `amount > 0`, the exact `transfer` name, duplicates and the 20-entry cap at install.
- **Storage is keyed per `(account, rule id)`** and every write requires the account's own authorization, which
  only the owner rule matches. Rule ids are never reused (OZ `NextId`), so a removed rule's leftovers cannot be
  re-attached to a new rule.
- **Tests without auth mocking.** `agent_scenarios.rs` runs real `__check_auth` with real Ed25519 signatures
  and asserts exact error codes for each rejection.
- **Secret hygiene.** Keys are written only under `.secrets/` (mode 0600, gitignored); a scan of all 46 commits
  (`git log --all -p`) found no Stellar secret seed (`S…`, 56 chars), no hex seed in a `seed` / `secret` JSON
  field, no PEM private key, no GitHub / Vercel / AWS token pattern, and no tracked `.env` or `.secrets/` file
  (only `.env.example`). The panel never touches `localStorage`, `sessionStorage`, URLs or `console`.
- **Backup crypto is sound.** PBKDF2-SHA256 600,000 iterations, 16-byte random salt and 12-byte random IV per
  backup (`getRandomValues`), AES-256-GCM, the header bound as additional data, non-extractable key.
- **Headers.** The live site serves a strict CSP (no `unsafe-inline`, `connect-src` limited to the testnet RPC,
  Horizon and Friendbot, `frame-ancestors 'none'`), `nosniff`, `no-referrer`, `X-Frame-Options: DENY`, COOP and
  (from Vercel) HSTS with `preload`. Fonts are self-hosted; outbound links use `noopener noreferrer`.

## Tool output

- `cargo test` in `contracts/` (before the PoCs): 5 + 14 + 27 passed. With `review_poc.rs`: 5 + 14 + 2 + 27.
- `cargo test` in `contracts/mldsa-verifier/`: 11 + 1 passed.
- `cargo clippy --all-targets`: 2 warnings, both `unnecessary_fallible_conversions` in
  `contracts/account/tests/agent_scenarios.rs:186` and `:602` (see I-06); none in contract code, none in
  `mldsa-verifier`.
- `npm audit` and `npm audit --omit=dev`: 0 vulnerabilities.
- `cargo tree`: contracts depend on `soroban-sdk =28.0.0` and `stellar-accounts =0.8.0`; the verifier on
  `soroban-sdk =30.0.0`. `cargo audit` is not installed and was not installed (it needs the owner's OK).
- `node --test packages/client/test/*.test.ts`: 20 passed (12 digest, 4 client, 4 review PoCs). `npm run typecheck`
  passes with the PoC file.

## Findings

### M-01 Client signs the invocation the RPC returns, not the one it built

- Severity: Medium. Status: verified.
- Where: `packages/client/src/halyard.ts:289-316` (`recordAndSign`), used by every owner and agent call.
- Description: the client builds an operation, simulates it in recording mode and signs `entries[0]`
  (`:294`) from the RPC's answer. It checks only that the entry's address is the vault. The invocation inside
  the entry, its nonce and the ledger used for the expiry (`:300`) all come from the RPC and go straight into
  `authorizeEntry`. `checkDigestOnChain` (`:305`) asks the same RPC, so it cannot catch this. The owner signs on
  rule 0, a `Default` rule that matches every call.
- Impact: a hostile or compromised RPC endpoint (or a build with a hostile `VITE_RPC_URL` / `STELLAR_RPC_URL`)
  can return an auth entry for `transfer(vault, attacker, everything)` or `add_context_rule(...)` while the panel
  asks to pay 1 stroop; the owner's ML-DSA key signs it and the RPC can submit it itself within 100 ledgers.
  For the agent key the damage stays inside the agent rule's limits. On testnet the funds have no value; the
  same pattern with real funds would be serious, which is why this is Medium and not Low.
- PoC: `packages/client/test/review_poc.test.ts`, test "REVIEW M-01": a fake RPC answers a 1-stroop payment
  with a drain entry; the owner signs once and the signed entry's root invocation is the drain.
  Output: `ok 1 - REVIEW M-01: the owner key signs whatever invocation the RPC's recording simulation returns`.
- Fix: before signing, compare `unsigned.rootInvocation` with the invocation built locally from the operation
  (contract, function, every argument) and require no sub-invocations unless expected; refuse otherwise. Take
  the expiry from a ledger the client checked, and keep `AUTH_VALIDITY_LEDGERS` short.

### L-01 `submitForced` sends the transfer even when the enforcing simulation accepts it

- Severity: Low. Status: verified.
- Where: `packages/client/src/halyard.ts:336-370`; `simulationPassed = true` at `:342`, sent anyway at `:368`.
- Description: the "submit a call that is expected to be rejected" path records whether the enforcing simulation
  passed but sends the signed transaction in both cases. `agent/agent.ts` takes this path after any
  `SimulationError`, so a transient simulation error, or a window that rolled between the two simulations, turns a
  planned "❌ proof" into a real payment.
- Impact: low; the account's policies still decide on-chain, so only allowed payments can happen, and the panel
  labels them by on-chain status. The risk is a proof record that does not mean what it says.
- PoC: "REVIEW L-01" in `review_poc.test.ts`: with an accepting simulation, `agentTransferForced` submits one
  transaction and returns `SUCCESS`. Output: `ok 2 - REVIEW L-01: …`.
- Fix: if the enforcing simulation passes, do not send; return or throw "not rejected".

### L-02 Documented "remove and re-add the allowlist" step lets the agent pay anyone up to the limit

- Severity: Low. Status: verified.
- Where: `contracts/allowlist-policy/src/lib.rs:18-19` ("to change it the owner removes the policy and adds it
  again"); OZ `spending_limit::enforce` checks no recipient.
- Description: with policies present, OZ `do_check_auth` leaves signer and call checks to the policies. The
  spending limit only checks `fn_name == "transfer"`, a non-negative amount and that some signer authenticated.
  `remove_policy` and `add_policy` are separate owner transactions, so between them the agent rule has only the
  spending limit.
- Impact: in that gap the agent key, or a thief holding it, can pay any address (also `M` / `W`) up to the
  remaining budget. The panel has no `remove_policy` button, and the README (`README.md:248`) gives the safe
  procedure (remove the rule, add a new one), which contradicts the crate docs. `README.md:252-253` mentions
  removing both policies but not removing only the allowlist.
- PoC: `contracts/account/tests/review_poc.rs`, `review_l02_removing_the_allowlist_lets_the_agent_pay_anyone`:
  before removal C is refused (15) and a muxed A is refused (13); after `remove_policy(allowlist)` both pass, the
  limit still applies (3221) and `approve` is still refused (3223). Output: `test review_l02_… ok`.
- Fix: change the crate doc to the README's procedure (add a new rule with the new list, then remove the old
  rule), and add to the README that removing only the allowlist already opens any-recipient transfers.

### L-03 `rules()` stops at id 64: active rules with higher ids are not shown

- Severity: Low. Status: verified.
- Where: `packages/client/src/halyard.ts:236-250` (`maxId = 64`); used by `app/src/lib/vault.ts:223` (restore)
  and `:446` (status card).
- Description: ids only grow, removed ids are skipped, and the loop ends at id 64 even if fewer than `count`
  rules were found. Each id is one RPC simulation.
- Impact: after many add / revoke cycles, a still-active agent rule is missing from the status card, and a
  restore does not re-attach it, so the owner can believe no agent is active.
- PoC: "REVIEW L-03" in `review_poc.test.ts`: count 2, rules 0 and 70 exist; `rules()` returns only `[0]`.
- Fix: keep scanning until `count` rules are found (with a sane cap and a "more rules exist" warning), or read
  rule ids from the account's events.

### L-04 `xlm()` accepts `-0.5` as +0.5 XLM and hex / binary integers

- Severity: Low. Status: verified.
- Where: `packages/client/src/network.ts:37-41`; used for the panel's limit, migration and payment inputs.
- Description: the sign is lost when the integer part is `-0` (`"-0.5"` gives +5,000,000 stroops, `"-1.5"` gives
  −5,000,000), and `BigInt()` accepts `0x10` / `0b11` / `0o7` and surrounding spaces; `""` is 0.
- Impact: a typed limit or amount can differ from what the user meant. Negative and zero results are refused
  later, so no negative transfer is possible.
- PoC: "REVIEW L-04" in `review_poc.test.ts`.
- Fix: validate with `/^\d+(\.\d{1,7})?$/` before converting and reject everything else.

### L-05 815 tiny transfers fill the spending history and lock the agent rule for a window

- Severity: Low. Status: verified. Upstream behaviour (OZ `spending_limit`, `MAX_HISTORY_ENTRIES = 815`).
- Where: `stellar-accounts-0.8.0/src/policies/spending_limit.rs:169, :290`.
- Description: every transfer adds one history entry; at 815 entries in the window the policy refuses with 3224
  (`HistoryCapacityExceeded`) whatever budget is left.
- Impact: whoever holds the agent key (a thief included) can lock the rule for one window with 815 × 1-stroop
  payments to an allowlisted address (costing only fees). Funds stay safe and the owner is not affected.
- PoC: `review_l05_tiny_transfers_fill_the_history_and_lock_the_rule`: with a limit of 1,000,000, 815 × 1 pass,
  the 816th fails with 3224 while 999,185 is left, and passes again after `period_ledgers`. Output:
  `test review_l05_… ok` (about 28 s).
- Fix: document it; if it matters, wrap the policy with a minimum amount per transfer.

### I-01 Backup import has no upper bound on PBKDF2 iterations

- `app/src/lib/backup.ts:109` checks only `iterations >= 100,000`. A crafted backup file with, say, 2^31
  iterations keeps the tab busy for a very long time. Self-inflicted (the user picks the file). Fix: also refuse
  `iterations > 10,000,000`.

### I-02 Keys stay in JavaScript memory for the life of the tab

- `packages/client/src/mldsa.ts:26` keeps the ML-DSA secret key in a closure; `Vault` keeps the seed and the
  fee payer, agent and attacker secrets (`app/src/lib/vault.ts`). This matches the README ("exist only in the
  tab's memory"); JavaScript cannot reliably wipe them. One backup file holds all of them. Acceptable for a
  testnet demo; a real product would keep the owner key in a separate signer.

### I-03 Agent rules never expire

- `packages/client/src/halyard.ts:136` always passes `valid_until = None`. OZ supports an expiry ledger;
  offering one would limit the damage of a forgotten agent key.

### I-04 TTL

- OZ `spending_limit::install` (`spending_limit.rs:393`) writes the entry without extending its TTL; it is
  extended on later reads. The allowlist extends to 30 days at install and on every read. If an entry is archived
  the rule fails closed (no payment), so this is liveness only, like the shared contracts' and wasm TTL already
  noted in HANDOFF.

### I-05 README calls `/` and `/proof` placeholders

- `README.md:226` says the landing page and `/proof` are placeholders; both were built on day 5. Doc fix only.

### I-06 Two clippy warnings in test code

- `contracts/account/tests/agent_scenarios.rs:186` and `:602`: `ScAddress::try_from(..).unwrap()` can be
  `ScAddress::from(..)`.

## Claims checked against the code

| Claim | Where | Result |
|---|---|---|
| Owner management needs the ML-DSA owner; only rule 0 matches `CallContract(account)` | account lib docs | Holds (`s06`, `agent_key_on_the_owner_rule_cannot_withdraw`) |
| Agent limited to `transfer` on the token, listed plain recipients, within the limit | README, allowlist docs | Holds while both policies are installed; see L-02 |
| "Both policies are uninstalled with" `remove_context_rule` | account lib docs | Holds; OZ uses `try_uninstall` (best effort), ids are not reused |
| Spending limit is OZ's example, logic unchanged | spending-limit lib docs | Holds (diff vs `v0.8.0`) |
| ML-DSA verifier unchanged from Starseal except Cargo and vector path | THIRD_PARTY_NOTICES | Holds (diff vs `55f5a15`) |
| No `mock_all_auths` in `agent_scenarios.rs` | README | Holds (`review_poc.rs` mocks only owner set-up, documented) |
| Keys only in tab memory; nothing to storage, logs or URLs | README | Holds (grep of `app/`, `agent/`, `packages/client`) |
| Backup: PBKDF2-SHA256 600k, AES-256-GCM, header as AAD | README | Holds; see I-01 |
| "To change [the allowlist] the owner removes the policy and adds it again" | allowlist lib docs | Unsafe procedure; contradicts README:248 (L-02) |
| `/` and `/proof` are placeholders | README:226 | Stale (I-05) |

## PoC files

- `contracts/account/tests/review_poc.rs`: run with `(cd contracts && cargo test -p halyard-account --test review_poc)`.
- `packages/client/test/review_poc.test.ts`: run with `node --test packages/client/test/review_poc.test.ts`.

The PoCs assert today's behaviour. When a finding is fixed, its PoC should be turned into a regression test that
asserts the fixed behaviour.
