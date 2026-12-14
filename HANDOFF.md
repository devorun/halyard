# HANDOFF

Written 2026-12-15 at the end of session 1: the context limit was reached before day 2 started.
Read `CLAUDE.md`, `docs/2026-12-14-halyard-design.md` and `docs/SPIKE.md` first.

## Done

- **Day 1 spike passed** (see `docs/SPIKE.md`).
  - An ML-DSA-65 authorized 10 XLM transfer out of an OZ smart account succeeded on testnet.
  - The same transfer with a corrupted signature failed on-chain.
  - Recommendation: approach A.
- **Decision recorded in `docs/SPIKE.md` → Decisions:**
  - We write our own recipient allowlist policy on the `stellar-accounts` 0.8.0 `Policy` trait.
  - OZ `recipient_guard` (#1008) is a reference only, credited under MIT.
  - Muxed addresses are rejected or tested.
- `CLAUDE.md` holds the development rules. The README starts with the testnet / not audited notice.
- Commits on `main` (all pushed): `3c6bc66`, `22369f3`, `17e40b1`, `a597587`, `4eaaf90`, `2f150bf`.

## In progress

Nothing. **The day-2 task has not been started** (no files changed for it).

## Next steps (day-2 brief, unchanged)

The owner's day-2 prompt defines steps A–D. Each step gets its own commit.

### A. Preparation
1. Check that `THIRD_PARTY_NOTICES.md` lists `test-vectors/starseal/`. It currently does: Starseal section, "Files used".
2. Measure the close times of the last ~100 testnet ledgers. Write the average, min/max and the ledger count for a ~10 minute window to `docs/SPIKE.md`. Keep the measuring script in `scripts/`.

### B. `contracts/allowlist-policy`
- Built on `stellar-accounts` 0.8.0 and soroban-sdk 28.
- Storage is keyed by (account, context rule id).
- Install parameters: the token address and at most 20 recipients.
- `enforce` panics unless all of these hold: the call targets the token; the function is exactly `transfer`; `from` == the account; `to` is a plain `Address`, not muxed (M or W); `amount > 0`; `to` is in the list.
- `uninstall` clears the storage.
- The policy gets its own unit tests.

### C. Halyard account (`contracts/account`)
- **Owner rule (Default):** `External(ML-DSA verifier, sha256(pk))`.
- **Agent rule:** `CallContract(XLM SAC)`. The signer is the agent's Ed25519 key. Its policies are OZ spending_limit (limit and window as parameters) and allowlist-policy.
- **Ed25519 signer choice:** document it in `docs/SPIKE.md`. OZ v0.8.0 does have Ed25519 verifier code:
  - `packages/accounts/src/verifiers/ed25519.rs`
  - the example contract `examples/multisig-smart-account/ed25519-verifier`
  - So `External` is likely possible. Verify this before choosing.
- **Spending limit references:**
  - `packages/accounts/src/policies/spending_limit.rs`
  - `examples/multisig-smart-account/spending-limit-policy`
- **Policy trait:** `packages/accounts/src/policies/mod.rs`.

### D. Tests
- Scenarios 1–10 from the day-2 prompt.
- No `mock_all_auths` in negative tests. A mock ML-DSA verifier is allowed for owner tests (the SDK 28 test host has no ML-DSA host functions); say so explicitly.
- Add every mock or gap to the README limits section.

## Commands

```sh
# WSL Ubuntu, in ~/halyard
(cd contracts/mldsa-verifier && cargo test)     # 12 tests
(cd contracts/account && cargo test)            # 5 tests (mock verifier)
stellar contract build --manifest-path contracts/mldsa-verifier/Cargo.toml
stellar contract build --manifest-path contracts/account/Cargo.toml
npm install && npm run test:digest && npm run typecheck
npm run spike                                   # testnet: deploys new contracts each run
```

Reference sources (read-only, outside the repo):
- `~/halyard-research/Starseal` at `55f5a15`
- `~/halyard-research/stellar-contracts`, with tags fetched. Use `git show v0.8.0:<path>`.

## Deployed contracts (testnet, spike final run)

| What | ID |
|---|---|
| ML-DSA verifier | `CAHCWBKSLMKQCBKBD2UC2TRYXYLUS2XNQ654BOADSAPQMOKVOD5I7EXX` |
| Spike account | `CB4KLW7OJYSW7L2N3Q6CUTSDGHSR4FRZMMOH3ZSR5L24LE5LRFUAXEFP` |
| Native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

Tx hashes are listed in `docs/SPIKE.md` section 3.

Testnet identities live in stellar-cli's config, not in the repo: `halyard-spike-payer` and `halyard-spike-recipient`. The ML-DSA spike key is in `.secrets/` (gitignored). Do not open it.

## Open issues

- **Separate workspaces.** The account is on soroban-sdk 28 (OZ 0.8.0) and the verifier on 30.0.0. OZ `main` has moved to SDK 30 (#1021), but no release yet. A new policy crate also needs SDK 28 to match the account.
- **CAP-71 credentials.** Protocol 30 simulation returns `ADDRESS_V2` credentials. The client must sign through `authorizeEntry` with a callback (see `scripts/spike/spike.ts`).
- **stellar-sdk 17 XDR API.** It uses readonly properties, not getter methods.
- **First-use rent.** About 0.056 XLM of rent on the first use after deploy (OZ extends the TTL of its persistent entries).
