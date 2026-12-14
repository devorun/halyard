# Third-party notices

## Starseal — ML-DSA verifier and test vectors

- Source: https://github.com/Starseal-soroban/Starseal
- Commit: `55f5a153e078effcd84f0df6de977ffd650e3692` (2026-12-07)
- Files used:
  - `contracts/mldsa-verifier/src/lib.rs`, `src/test.rs`, `tests/vectors.rs` → `contracts/mldsa-verifier/`
  - `test-vectors/ml-dsa.json`, `test-vectors/auth-digest.json` → `test-vectors/starseal/`
- Changes:
  - `Cargo.toml` rewritten as a standalone workspace on `soroban-sdk =30.0.0` (upstream pins `=30.0.0-rc.1`).
  - The `include_str!` path in `tests/vectors.rs` points at `test-vectors/starseal/`.
  - The contract source is otherwise unchanged.

```
MIT License

Copyright (c) 2026 Starseal-soroban

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## OpenZeppelin Stellar Contracts — `stellar-accounts` 0.8.0

- Source: https://github.com/OpenZeppelin/stellar-contracts (crates.io `stellar-accounts = "=0.8.0"`)
- License: MIT
- Used as a Cargo dependency, not vendored.
- `contracts/ed25519-verifier` and `contracts/spending-limit-policy` are OpenZeppelin's example contracts
  `examples/multisig-smart-account/ed25519-verifier` and `.../spending-limit-policy` at tag `v0.8.0`, with
  renamed crates and types and added doc comments. The logic is `stellar_accounts::verifiers::ed25519` and
  `stellar_accounts::policies::spending_limit`, unchanged.
- `contracts/allowlist-policy` is our own code. Its enforcement checks (rule token, exact `transfer`,
  `from` = smart account, positive amount, recipient on the list) and several of its tests follow the logic of
  OpenZeppelin's `recipient_guard` policy (`packages/accounts/src/policies/recipient_guard.rs`, PR #1008,
  `main` at `a3725b8`, unreleased). It was used as a reference only. Differences: plain `Address` recipients
  (muxed rejected), the token is an install parameter, every rule signer must authenticate, and the list is
  fixed at install time.

```
MIT License

Copyright (c) 2024 OpenZeppelin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## npm packages (spike script)

- `@stellar/stellar-sdk` — Apache-2.0
- `@noble/post-quantum`, `@noble/hashes` — MIT
