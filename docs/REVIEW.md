# Halyard independent code and security review

Date: 2026-12-20. Commit reviewed: `7c630e0` (`main`). Testnet only. Not audited: this is an internal review
by a session that did not write the code, not a professional audit.

Method: code first (contracts, `packages/client`, `app/`, `scripts/`, repo), findings written down, and only then
compared with the claims in `README.md`, `docs/SPIKE.md` and the design notes. The vendored code was diffed against
its sources: Starseal at `55f5a15` and OpenZeppelin `stellar-contracts` tag `v0.8.0`. OpenZeppelin's
`stellar-accounts` 0.8.0 source (`do_check_auth`, `spending_limit`) was read from the cargo registry. Every
verified finding has a proof-of-concept test that passes against the current code; the PoCs touch no network.

## Summary

| ID | Title | Severity | Finding | Status |
|---|---|---|---|---|
| M-01 | Client signs the invocation the RPC returns, not the one it built | Medium | Verified (PoC) | Fixed in 9b07455 |
| L-01 | `submitForced` sends the transfer even when the enforcing simulation accepts it | Low | Verified (PoC) | Fixed in 9b07455 |
| L-02 | Documented "remove and re-add the allowlist" step lets the agent pay anyone up to the limit | Low | Verified (PoC) | Documented (crate doc and README now say: replace the whole agent rule; contract code unchanged) |
| L-03 | `rules()` stops at id 64: active rules with higher ids are not shown | Low | Verified (PoC) | Fixed in 5950f53 |
| L-04 | `xlm()` accepts `-0.5` as +0.5 XLM and hex / binary integers | Low | Verified (PoC) | Fixed in 5950f53 |
| L-05 | 815 tiny transfers fill the spending history and lock the agent rule for a window | Low | Verified (PoC) | Documented (upstream OZ behaviour; README Limits: no funds lost, owner replaces the rule) |
| I-01 | Backup import has no upper bound on PBKDF2 iterations | Info | Verified (code) | Fixed in 5950f53 |
| I-02 | Keys stay in JavaScript memory for the life of the tab | Info | Verified (code) | Accepted (testnet demo; JavaScript cannot reliably wipe memory; the README says keys live in the tab's memory) |
| I-03 | Agent rules never expire (`valid_until` is always `None`) | Info | Verified (code) | Fixed in 87f8bd0 (optional expiry; blank = no expiry) |
| I-04 | TTL: spending-limit entries get no TTL extension at install; shared contracts depend on TTL | Info | Verified (code) | Accepted (liveness only, fails closed; extending the shared contracts' TTL is a HANDOFF next step) |
| I-05 | README calls `/` and `/proof` placeholders | Info | Verified (doc) | Fixed in 7acc35e |
| I-06 | Two clippy warnings in test code | Info | Verified (tool) | Fixed in 7acc35e |

Status was added after the review, when the findings were fixed (2026-12-21); see "Resolution" below.
The contracts were not changed: L-02's fix is a doc comment, and the shared contracts on testnet are the
ones of the reference run.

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

The PoCs asserted the behaviour at review time. The client ones for fixed findings (M-01, L-01, L-03, L-04) are
now regression tests that assert the fixed behaviour (marked "(fixed)"); I-03 got its own tests there. The Rust
PoCs (L-02, L-05) still pass unchanged: both are documented, not fixed in code, and the contracts did not change.

## Resolution (2026-12-21)

Fixed in `packages/client` and `app/` only; no contract code changed, the shared testnet contracts and the
reference proof (`docs/proof/latest.json`) are untouched.

- **M-01** (`9b07455`): `recordAndSign` compares the RPC's auth entry with the call the client built
  (`expectedInvocation`: contract, function, every argument, no sub-invocations) and throws
  `AuthEntryMismatchError` before any key signs. One code path serves the owner (ML-DSA-65) and the agent
  (Ed25519). Tests: drain entry refused for the owner; changed amount, recipient, contract, function and an extra
  sub-invocation refused for the agent; an exact entry is signed once. Also checked against real testnet
  recording simulations (read-only, nothing signed or sent) of `transfer` (agent and owner), `add_context_rule`
  and `remove_context_rule`: all four real entries match. Not changed: the expiry still comes from the RPC's
  `latestLedger` + 100.
- **L-01** (`9b07455`): `submitForced` throws `NotRejectedError` and sends nothing when the enforcing simulation
  accepts the call; `ForcedOutcome.simulationPassed` was removed.
- **L-03** (`5950f53`): `rules()` reads ids in pages until it has found `get_context_rules_count()` rules (page size
  = rules still missing or removed ids seen so far, at most 16 in parallel; one call per rule when nothing was
  removed) and throws instead of returning an incomplete list.
- **L-04** (`5950f53`): `xlm()` accepts only `^\d+(\.\d{1,7})?$` and a result above 0; signs, spaces, exponents,
  hex / binary / octal, empty input and zero throw `RangeError`. The panel trims its inputs before calling it.
- **I-01** (`5950f53`): a backup with more than 10,000,000 PBKDF2 iterations is refused before key derivation.
- **I-03** (`87f8bd0`): optional "Expires after (hours)" on the panel's agent rule (blank = no expiry), hours →
  ledgers at 5 s per ledger, `valid_until` = latest ledger + that many ledgers when the owner signs; the status card
  shows the time left and the ledger, and marks an expired rule "expired". `AgentRuleParams.validUntil` in the client.
- **L-02, L-05, I-05, I-06** (`7acc35e`): the allowlist crate doc now says to replace the whole agent rule (remove the
  rule, add a new one; the wasm is byte-identical, checked with `stellar contract build`), the README Limits list
  the any-recipient gap without the allowlist and the 815-entry lock (no funds lost; the owner replaces the rule),
  the stale "placeholders" sentence is gone, and the two clippy warnings are fixed (`ScAddress::from`).

### Tool output after the fixes

- `cargo test` in `contracts/`: 5 + 14 + 2 + 27 passed; in `contracts/mldsa-verifier/`: 11 + 1 passed.
- `cargo clippy --all-targets`: no warnings in either workspace.
- `node --test packages/client/test/*.test.ts`: 12 digest + 5 client + 11 review tests passed.
- `cargo audit` (cargo-audit 0.23.0, installed with the owner's OK; advisory database of 2026-12-21), same result
  in both workspaces: **2 vulnerabilities, both only in the host / test build**, not in the contract wasm
  (`cargo tree -i <crate> --target wasm32v1-none -e normal` prints nothing for them):
  - `crypto-bigint` 0.5.5, RUSTSEC-2026-0387 (timing variability), via `soroban-env-host` 28 / 30;
  - `curve25519-dalek` 4.1.3, RUSTSEC-2026-0620 (AVX-512 backend scalar multiplication), via `ed25519-dalek`
    ← `soroban-env-host`.
  Warnings: `chrono` and `paste` unmaintained (host / proc-macro only); in `contracts/` also nine "unsound"
  advisories for `heapless` 0.8.0 (RUSTSEC-2026-0574 … -0582). `heapless` is the one of these that is in the
  wasm, through `stellar-strkey` 0.0.16 ← `soroban-sdk` 28; `stellar-strkey` uses only `heapless::String` and
  `Vec`. Accepted: the versions are pinned by `soroban-sdk =28.0.0` / `stellar-accounts =0.8.0` (and
  `soroban-sdk =30.0.0` for the verifier), the contracts are not changed in this round, and the vulnerable code
  runs in tests and tools, not on-chain. Revisit when OpenZeppelin releases `stellar-accounts` on a newer SDK.
- `npm audit` and `npm audit --omit=dev`: 0 vulnerabilities.

### Testnet check after the fixes

- `npm run demo -- --regression` with the fixed client: **DEMO PASSED, 26/26**, 7 expected rejections on-chain
  (`docs/proof/regression-2026-12-20T22-30-33Z.json`; `latest.json` and the README table untouched).
  `proof:verify` on it: 26/26, 7 error codes checked against the RPC.
- Panel on the live site (production build of `87f8bd0`): vault → migrate → demo agent → agent rule with a 2-hour
  expiry (`valid_until` ledger 6357894, shown on the status card) → ✅ A 10 XLM → ❌ C 5 XLM (15), no console
  errors. Record `docs/proof/panel-e2e-2026-12-21.json`; `proof:verify` on it: 7/7, code 15 checked via the RPC
  (both in `00ba420`).

## Max-payment policy and client changes (2026-12-22)

Scope: `contracts/max-payment-policy` (`fd53fd6`) and the client, panel and script changes that use it (`b4a8104`), read at
`1c586da`. Not audited: an internal review, this time by the assistant session that continues the same work and not by an
outside party, so it is weaker evidence than an independent review. Same method: code first, findings written down, then
compared with the README, plus proof-of-concept tests that touch no network. New in this round: a mutation check, 13
one-line faults put into a copy of the contract to see whether its own tests notice.

| ID | Title | Severity | Finding | Status |
|---|---|---|---|---|
| MP-01 | `limit` and transfer amounts accept a JS number and can lose precision above 2^53 | Low | Verified (PoC) | Fixed (same day, with the token choice in the client) |
| MP-02 | Token errors are described as policy or account refusals (codes 10 and 13 overlap) | Low | Verified (PoC) | Fixed (same day: the contract that raised the code decides the text) |
| MP-03 | `maxPayment()` returns "no cap" if the rule uses another max-payment contract than the configured one | Info | Verified (PoC) | Open (only with a changed `VITE_MAX_PAYMENT_POLICY`) |
| MP-04 | The cap is per transfer and can be split | Info | Verified (test) | Documented (README: Security model and Limits) |
| MP-05 | A cap equal to the budget never refuses anything either, but the panel warns only above it | Info | Verified (code) | Accepted (harmless) |
| MP-06 | A stored cap lives 30 days after its last use | Info | Verified (code) | Accepted (as I-04: liveness only, fails closed) |
| MP-07 | The signer-count check has no test of its own | Info | Verified (mutation) | Accepted (redundant with OpenZeppelin's own check) |

No Critical, High or Medium findings. Nothing found lets an agent key move more than the cap in one transfer on a rule
that has the policy, or change or remove the cap.

### What was checked

- **The checks in `enforce`.** The account's authorization, every signer of the rule, the rule's contract, the exact name
  `transfer`, exactly three arguments, `from` = the vault, `0 < amount <= cap`. Undecodable arguments are refused. There is
  no arithmetic, so nothing can overflow; `i128::MAX` and `i128::MIN` are tested.
- **Who can change a cap.** `install` and `uninstall` need the account's authorization, which only the owner rule gives:
  the agent rule matches calls to the token only. There is no setter, admin or upgrade function. The key is
  `(account, rule id)` and OpenZeppelin never reuses rule ids.
- **Several transfers in one transaction** each need their own authorization and run `enforce` separately. The cap holds
  for each, the spending limit for their sum.
- **Together with the other policies.** OpenZeppelin runs every policy of the rule, and one panic fails the whole
  authorization, so a refusal by the cap also undoes the spend the spending limit has just recorded (tested on the
  account). Removing the rule calls `try_uninstall`, so this policy cannot block a revoke.
- **Error codes** 101 to 111 do not overlap with the allowlist (1 to 15), the token (1 to 13) or OpenZeppelin (3000 and up).
- **Client.** Without `maxPerPayment` the policies argument is byte for byte the earlier one (tested). The cap is
  validated before anything is signed, and the M-01 comparison covers the whole `add_context_rule` call, cap included.
- **On-chain.** The policy on testnet runs wasm `2bc7b13b...`, the same hash as a clean local build (`proof:verify`
  re-reads the deployed one).
- **Mutation check.** 12 of 13 faults made the contract's tests fail: cap comparison, zero amount, sender, contract,
  function, argument count, no signers, signer membership, missing `require_auth`, zero cap, second install, storage key
  without the rule id. The one that survived is MP-07.

### Findings

- **MP-01** `packages/client/src/halyard.ts` (`agentPolicyMap`, `transferOp` in `tx.ts`). The types say `bigint`, but only
  `maxPerPayment` is checked at run time. A plain JavaScript caller passing `9007199254740993` gets a limit of
  `9007199254740992`; zero and negative limits are refused only on-chain (OpenZeppelin 3222). The panel and the scripts
  always pass `bigint` from `xlm()`. **Fixed:** limit, cap and transfer amounts must be a `bigint` from 1 to `i128::MAX`,
  checked before anything is built or signed.
- **MP-02** `app/src/lib/errors.ts` (`describeRejection`). The codes are looked up without the contract that raised them.
  The token's 13 (no trustline) is the allowlist's 13 (muxed recipient), and its 10 (balance too low) reads "The account
  rejected the call". Reachable in the panel today: a payment within the budget but above the vault's balance. The wrong
  text changes no decision. **Fixed:** `agentPay` passes the contract that raised the error (`explainRefusal`), and the token's
  codes get their own text.
- **MP-03** `HalyardClient.maxPayment`. "Not installed" in the configured contract is read as "no cap". The chain still
  enforces the real cap; only the display is wrong.
- **MP-04** Test `split_payments_pass_the_cap_and_stop_at_the_limit` in `contracts/account/tests/usdc.rs`.
- **MP-07** Removing `authenticated_signers.len() != context_rule.signers.len()` changes no test result. OpenZeppelin hands
  a policy only signers that belong to the rule, and the membership check already requires all of them.

Limits of this review: the policy's Rust tests use a mock ML-DSA verifier for the owner, as elsewhere, and the testnet
record covers codes 111 and 15 only; the other refusals are covered by tests.

PoCs: the "REVIEW MP" tests in `packages/client/test/review_poc.test.ts`. "(fixed)" tests assert the fixed
behaviour, the others the behaviour described here.

### Token choice and USDC in the client (2026-12-22, later the same day)

Scope: `46289ca` (`packages/client/src/tokens.ts`, the `token` parameter in `halyard.ts`, `scripts/usdc-*.ts`). Checked by
the session that wrote it, so this is a self-check, weaker still than the review above. No contract changed. No findings;
what was looked at:

- Without `token` the rule and its policies are byte for byte the earlier XLM ones (tested). With it, the rule's context
  and the allowlist's token come from the same value, so they cannot disagree.
- The trustline check runs before anything is signed, but it trusts the RPC and the state can change afterwards. It saves
  a failed transaction; it is not a protection. The token contract enforces trustlines.
- Amounts are `bigint` from parsing to the transaction. XLM and USDC both have 7 decimals; `tokenInfo` knows only these two
  and refuses USDC on any network but testnet.
- The purchase accepts only quotes that end in Circle's testnet issuer and lets the network enforce the maximum price
  (`sendMax`). Whoever sells on the testnet DEX sets the price up to that maximum. Only test XLM is spent.
- MP-02 matters more with USDC (the token's own codes 10 and 13). `demo:usdc` and `proof:verify` compare the contract that
  raised the error as well as the code; the panel did not at that time and does since the MP-02 fix.

## Independent review before submission (2026-12-22)

Scope: `main` at `1d3a332`. The max-payment policy, `packages/client` (USDC, fees, submit), `packages/mcp`, the owner key
encryption, the x402 patch, "Try to rob this vault" (`rob-session.ts`, `rob-input.ts`, `handoff.ts`, `app/src/rob/`), the panel
(`vault.ts`, `errors.ts`), and the claims in README, `docs/` and on the site against the code, the proof files and the
compared projects' repositories. Not audited: the reviewer was a fresh AI agent that had not written the code, working in
its own clean clone. The session that made the fixes checked every finding again before changing anything. Two rounds; the
second one tried to break the fixes, live on testnet.

**No Critical and no High finding. None needs a contract change, and no contract changed.** All findings below are verified.

| ID | Title | Severity | Status |
|---|---|---|---|
| R-01 | Panel: if the answer to "add rule" got lost, a second click made a second rule, and "Revoke agent" removed only that one | Medium | Fixed in b4ba229 |
| R-02 | After the README's `demo:max-payment`, `app:test` and `config:check` failed, and `proof:verify` checked the visitor's record instead of ours | Low | Fixed in 701dfc7, 1906f13 |
| R-03 | Panel: a payment not confirmed within 60 s was shown as ❌ although it could still go through | Low | Fixed in b4ba229, 1906f13 |
| R-04 | The texts about keys named reload and close, not a click to another page of the site, which drops them too | Low | Fixed in b4ba229, 09649df (texts; the keys still go) |
| R-05 | "The budget that is left. Nothing else.": the budget comes back every window until the owner revokes | Low | Fixed in 09649df |
| R-06 | COMPARISON.md: later payments of the showcase vault are not in `docs/proof/` | Low | Fixed in 3c321df |
| R-07 | The demo printed hashes instead of the promised links, and a stack trace on a second run the same day | Info | Fixed in 701dfc7 |
| R-08 | MCP `pay` answered "RESULT UNKNOWN" for an amount above i128 although nothing was sent | Info | Fixed in 704980f |
| R-09 | `mcp:setup --password-stdin` refused a short password only after deploying a vault | Info | Fixed in 704980f |
| R-10 | COMPARISON.md left out Agent Card's freeze and in-place limits, and its commit | Info | Fixed in 3c321df |
| R-11 | Amount field: "12." got the message about 7 digits | Info | Fixed in 09649df |
| R-12 | An error answer of the RPC was shown as "[object Object]" (the Stellar SDK throws a plain object); found in the final check of the live site, not by the reviewer | Low | Fixed in 72ad94b |
| N-01 | Round 2: "Revoked" stayed on the card after a new rule was added | Low | Fixed in 1906f13 |
| N-02 | Round 2: an RPC error such as 504 while paying did not say that the payment may still land | Info | Fixed in 1906f13 |
| N-03 | Round 2: a local build after the demo showed the visitor's max-payment run on /proof | Info | Fixed in 1906f13 |
| N-04 | Round 2: after a lost "add rule" answer, "Revoke agent" stayed disabled for up to 15 s | Info | Fixed in 1906f13 |

- **R-01** `app/src/lib/vault.ts`. Shown on testnet with the panel's own functions and one faked RPC answer: after a successful
  revoke the agent key still paid 50 XLM (`bb6667095d298de0237f8cdd49296b2e2e7d12844029b16062f5e8a10bef78d8`). The chain did what its
  rules said; the panel lost track of a rule. **Fixed:** revoking removes every rule except the owner's and reads the chain
  again before it says so, as `mcp:revoke` does; adding first looks for a rule of the same agent key; a backup made before the
  rule finds it too. Checked on testnet in round 2: one rule after the retry, and 3000 for the agent key after a revoke of
  two rules. An owner rule added to a panel vault by other means would be removed as well (rule 0 never is).
- **Found sound:** no bypass of the cap, limit or allowlist; the client signs only the call it built; the MCP server's queue
  never pays twice by itself; encryption of the owner key and its files; the robbery flow, whose verdict matched the chain in
  10 live attempts; the patched x402 verifier; the served security headers; the links and numbers in the documents.
- **Clean clone, README only:** every step worked (`npm ci` 9 s, `demo:max-payment` 48 s, `proof:verify` 8 s, `mcp:setup` 41 s,
  `mcp:revoke` 12 s). What got in the way is R-02, R-07 and R-09.
- **Not covered:** wallet migration with a real extension, phones and screen readers, other browsers, the ML-DSA verifier's
  internals, a rebuild of the wasm, and a full run of `demo`, `demo:usdc` and `x402:demo`.

Tests: `app/src/lib/vault.test.ts` and the "REVIEW R-" tests in `packages/mcp/test` and `scripts/owner-file.test.ts`, each seen
failing before the fix; R-12 in `app/src/lib/lib.test.ts`.
