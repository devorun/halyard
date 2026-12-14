# Halyard

> Testnet only. Not audited. Not for real funds.
>
> Work in progress.

## What

Halyard is a Stellar smart account whose owner key is post-quantum (ML-DSA-65).
The owner can delegate limited spending power to an agent or app (Ed25519 key,
per-period budget, recipient allowlist) and revoke it with a single ML-DSA signature.

## Who

Anyone holding assets on Stellar who wants an owner key that is not exposed to
quantum attacks, and wants to let agents or apps spend on their behalf within hard,
on-chain limits.

## How to run

Prerequisites: Rust 1.91+ with `wasm32v1-none`, Stellar CLI 30.0.1+, Node 22.18+.

### Contracts and tests (no network)

```sh
(cd contracts && cargo test)                  # account, allowlist policy, agent scenarios (soroban-sdk 28)
(cd contracts/mldsa-verifier && cargo test)   # ML-DSA verifier: valid / corrupted signatures (soroban-sdk 30)
for c in account allowlist-policy ed25519-verifier spending-limit-policy mldsa-verifier; do
  stellar contract build --manifest-path contracts/$c/Cargo.toml
done
npm install && npm run test:digest && npm run typecheck
```

| Contract | What |
|---|---|
| `contracts/account` | Halyard smart account (OpenZeppelin `stellar-accounts` 0.8.0): ML-DSA owner rule, Ed25519 agent rules |
| `contracts/allowlist-policy` | Our recipient allowlist policy for the agent rule |
| `contracts/spending-limit-policy` | OpenZeppelin's rolling-window spending limit policy (example contract) |
| `contracts/ed25519-verifier` | OpenZeppelin's Ed25519 verifier (example contract), for the agent key |
| `contracts/mldsa-verifier` | Starseal's ML-DSA verifier, for the owner key |

Scenario tests (agent within limit, over limit, unlisted recipient, stolen key, approve/burn/other token,
owner-only operations, muxed recipients, zero amount, window reset, revocation):
`contracts/account/tests/agent_scenarios.rs`. Map of scenarios to tests: [docs/SPIKE.md](docs/SPIKE.md) section 10.

### Day-1 spike (testnet)

An ML-DSA-65 authorized XLM transfer through an OpenZeppelin smart account on Stellar **testnet**, plus a
corrupted-signature transfer that must fail on-chain. Results: [docs/SPIKE.md](docs/SPIKE.md).

```sh
npm run spike            # build, deploy, fund, transfer, negative test
npm run measure:ledgers  # read-only: testnet ledger close times
```

`npm run spike` creates two testnet identities with `stellar keys` (funded by Friendbot) and an ML-DSA-65 key
in `.secrets/` (gitignored). Nothing secret is printed.

Third-party code: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Limits (what is mocked or not done yet)

- **Not audited.** Testnet only.
- **Agent rules are not on testnet yet.** Only the day-1 owner-only spike was deployed. The agent rule,
  spending limit and allowlist are covered by Rust tests so far.
- **Owner signatures in the Rust account tests use a mock ML-DSA verifier.** The soroban-sdk 28 test host
  (needed by OpenZeppelin `stellar-accounts` 0.8.0) has no ML-DSA host functions. The mock accepts a
  signature only if it equals the auth digest it is asked to check, so the owner path still runs through
  `__check_auth`, but no ML-DSA cryptography runs in those tests. Real ML-DSA verification is covered by the
  verifier's own tests and the testnet spike.
- **Agent signatures in tests are real** Ed25519 signatures, checked by the real verifier contract. No test
  in `agent_scenarios.rs` uses `mock_all_auths`; only the issuer's `mint` in test setup is mocked.
- **Tests use a test Stellar Asset Contract for an issued asset**, not the native XLM SAC, which the test
  host cannot register. Same SAC code path.
- **`W...` muxed contract recipients are not exercised.** soroban-sdk 28 cannot represent them (a `W`
  strkey fails to convert, shown in scenario 7). The policy decodes `to` as a plain `Address`, so any
  muxed value is rejected; a `W` recipient on a Protocol 30 host has not been tested yet.
- **The allowlist is fixed at install time.** To change it, the owner removes the policy and adds it again.
- **Policy order.** When both policies reject a call, the error reported comes from whichever runs first
  (OpenZeppelin orders a rule's policies by address).
- **Removing policies.** If the owner removes both policies from the agent rule, OpenZeppelin falls back to
  plain signer matching for that rule. Revoke an agent with `remove_context_rule`, not `remove_policy`.
- **Spending window** is set in ledgers (120 ≈ 10 minutes on testnet at 5 s per ledger), so it is exact in
  ledgers and approximate in wall-clock time.
- Two Cargo workspaces: soroban-sdk 28 contracts in `contracts/`, the ML-DSA verifier (soroban-sdk 30) on its
  own, until OpenZeppelin releases `stellar-accounts` on soroban-sdk 30.

## Repository notes

- [CLAUDE.md](CLAUDE.md): development rules for the AI coding assistant.
