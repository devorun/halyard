# Halyard

> Work in progress. Testnet only. Not audited.

## What

Halyard is a Stellar smart account whose owner key is post-quantum (ML-DSA-65).
The owner can delegate limited spending power to an agent or app (Ed25519 key,
per-period budget, recipient allowlist) and revoke it with a single ML-DSA signature.

## Who

Anyone holding assets on Stellar who wants an owner key that is not exposed to
quantum attacks, and wants to let agents or apps spend on their behalf within hard,
on-chain limits.

## How to run

_Coming soon._ The day-1 spike (ML-DSA-authorized XLM transfer through an
OpenZeppelin smart account on testnet) will be runnable with `npm run spike`.
