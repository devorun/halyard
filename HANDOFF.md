# HANDOFF

Written 2026-12-15 at the end of session 2 (day 2 done).
Read `CLAUDE.md`, `docs/2026-12-14-halyard-design.md` and `docs/SPIKE.md` (sections 8–10 are day 2) first.

## Done

- **Day 1** (session 1): ML-DSA-65 owner transfer through an OpenZeppelin smart account on testnet. See `docs/SPIKE.md` 1–7.
- **Day 2** (session 2), one commit per step, all pushed:
  - A `491197d`: `scripts/measure-ledgers.ts` (`npm run measure:ledgers`). Testnet ledgers close every **5.000 s**
    (100 intervals, all 5 s; 1 s resolution), so a 10-minute window is **120 ledgers**. CLAUDE.md handoff rule now 50%.
  - B `219ca60`: `contracts/allowlist-policy` (own code, OZ `recipient_guard` as MIT reference), 27 unit tests.
    SDK 28 crates now share the Cargo workspace `contracts/Cargo.toml`; `mldsa-verifier` stays on its own (SDK 30).
  - C `a686e4c`: `contracts/ed25519-verifier` and `contracts/spending-limit-policy` (OZ v0.8.0 example contracts),
    account documented as owner rule 0 (`Default`, ML-DSA) + agent rules (`CallContract(XLM SAC)`, Ed25519,
    spending limit + allowlist). Agent signer = `External`, reasons in `docs/SPIKE.md` 9.1.
  - D `34e6b53`: `contracts/account/tests/agent_scenarios.rs`, scenarios 1–10 + 4 extra, no `mock_all_auths`,
    exact rejection reasons checked. Scenario map in `docs/SPIKE.md` 10, limits in README.

## Next steps (not started; wait for the owner's day-3 brief)

- Deploy to testnet: Ed25519 verifier, spending-limit policy, allowlist policy, a new Halyard account.
- TS client: owner adds the agent rule with an ML-DSA signature (`add_context_rule`, args as in
  `add_agent_rule()` in the scenario test), agent transfers with Ed25519 (same auth-entry shape as the spike,
  signer = `External(ed25519_verifier, agent_pk)`, `sig_data` = 64-byte signature over the 0.8.0 digest).
- Demo script for the design doc's section 8 story, with tx hashes into README.
- Test a `W` recipient on testnet if Protocol 30 supports muxed contract addresses.

## Commands

```sh
# WSL Ubuntu, in ~/halyard
(cd contracts && cargo test)                    # 5 + 14 + 27 tests (soroban-sdk 28)
(cd contracts/mldsa-verifier && cargo test)     # 11 + 1 tests (soroban-sdk 30)
for c in account allowlist-policy ed25519-verifier spending-limit-policy mldsa-verifier; do
  stellar contract build --manifest-path contracts/$c/Cargo.toml; done
npm install && npm run test:digest && npm run typecheck
npm run measure:ledgers                         # read-only RPC
npm run spike                                   # testnet: deploys new contracts each run (day-1 owner-only flow)
```

SDK 28 wasm files are now in `contracts/target/wasm32v1-none/release/` (the spike script was updated).

Reference sources (read-only, outside the repo):
- `~/halyard-research/Starseal` at `55f5a15`
- `~/halyard-research/stellar-contracts` (tags fetched; `git show v0.8.0:<path>`, `recipient_guard` on `main` `a3725b8`)

## Deployed contracts (testnet, day-1 spike only)

| What | ID |
|---|---|
| ML-DSA verifier | `CAHCWBKSLMKQCBKBD2UC2TRYXYLUS2XNQ654BOADSAPQMOKVOD5I7EXX` |
| Spike account | `CB4KLW7OJYSW7L2N3Q6CUTSDGHSR4FRZMMOH3ZSR5L24LE5LRFUAXEFP` |
| Native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

Testnet identities live in stellar-cli's config: `halyard-spike-payer`, `halyard-spike-recipient`.
The ML-DSA spike key is in `.secrets/` (gitignored). Do not open it.

## Open issues

- **Owner path in Rust tests is mocked** (no ML-DSA host functions in the SDK 28 test host). Real ML-DSA only
  in the verifier tests and on testnet.
- **`W` recipients** cannot be built in SDK 28; policy rejects any non-`Address` `to`, untested on P30.
- **Two workspaces** until OZ releases `stellar-accounts` on soroban-sdk 30.
- **CAP-71 credentials** (P30 simulation returns `ADDRESS_V2`): sign through `authorizeEntry` with a callback
  (see `scripts/spike/spike.ts`).
- **First-use rent** about 0.056 XLM after deploy (OZ TTL extension); new policy entries will add some too.
