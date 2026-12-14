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

Day-1 spike: an ML-DSA-65 authorized XLM transfer through an OpenZeppelin smart
account on Stellar **testnet**, plus a corrupted-signature transfer that must fail
on-chain. Results: [docs/SPIKE.md](docs/SPIKE.md).

Prerequisites: Rust 1.91+ with `wasm32v1-none`, Stellar CLI 30.0.1+, Node 22.18+.

```sh
npm install
npm run test:digest                               # off-chain digest/encoding checks
(cd contracts/mldsa-verifier && cargo test)       # verifier: valid / corrupted signatures
(cd contracts/account && cargo test)              # account wiring (mock verifier)
npm run spike                                     # build, deploy, fund, transfer, negative test
```

`npm run spike` creates two testnet identities with `stellar keys` (funded by
Friendbot) and an ML-DSA-65 key in `.secrets/` (gitignored). Nothing secret is printed.

Third-party code: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Repository notes

- [CLAUDE.md](CLAUDE.md): development rules for the AI coding assistant.
