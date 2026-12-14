# HANDOFF

Written 2026-12-15 at the end of session 3 (day 3 done).
Read `CLAUDE.md`, `docs/2026-12-14-halyard-design.md` and `docs/SPIKE.md` (section 11 is day 3) first.

## Done

- **Day 1** (session 1): ML-DSA-65 owner transfer through an OpenZeppelin smart account on testnet. `docs/SPIKE.md` 1–7.
- **Day 2** (session 2): allowlist policy, Ed25519 verifier, spending limit policy, 46 Rust tests. `docs/SPIKE.md` 8–10.
- **Day 3** (session 3), one commit per step, all pushed:
  - A `9c1203a`: `packages/client` TS library (deploy, owner ML-DSA ops, agent Ed25519 transfers,
    `submitForced` for on-chain rejections, balance / budget / allowlist / rule reads). `test:digest` moved there;
    new `test:client`.
  - B `574c6ce`: `agent/agent.ts` (rule-based agent, proof mode) and `scripts/demo.ts` (`npm run demo`).
  - C `70d5d33`: `docs/proof/` (3 runs, all 26/26), `npm run proof:verify` (Horizon), `npm run proof:readme`,
    README how-to-run + reference table, SPIKE.md section 11.
- `W` (muxed contract, CAP-84) recipient tested on testnet: reaches the allowlist policy, rejected with 13.

## Next steps (wait for the owner's day-4 brief)

- Web panel (`app/`): ML-DSA key in the browser, migration, add / revoke agent, budget and rules view.
- Demo video.
- Owner decisions listed in the day-3 report (see below).

## Commands

```sh
# WSL Ubuntu, in ~/halyard
npm install
npm run demo                  # testnet: new keys, deploy, whole scenario, writes docs/proof/
npm run proof:verify          # Horizon check of docs/proof/latest.json (or pass a file)
npm run proof:readme          # copy latest.json into README.md
npm run test:digest && npm run test:client && npm run typecheck
(cd contracts && cargo test)                    # 5 + 14 + 27
(cd contracts/mldsa-verifier && cargo test)     # 11 + 1
```

`HALYARD_SKIP_BUILD=1 npm run demo` skips `stellar contract build`. A run takes about 3 minutes.

## Reference deployment (run `2026-12-14T23-14-26Z`)

Contract IDs are in README ("Testnet reference run") and `docs/proof/latest.json`.
Keys of every run are in `.secrets/demo/<run id>.json` (gitignored). Do not open them.

## Open issues

- **Rejected tx resources are built by hand** (`submitForced`): union of a recording simulation of the call and
  an enforcing simulation of an allowed transfer, +50%. Works for all 7 rejection cases; the demo checks the
  failure is `invokeHostFunctionTrapped` with the expected contract error, not a resource error.
- **Policy order** decides the error of the stolen-key transfer to the attacker (3221 in run 1, 15 in runs 2–3);
  both are accepted.
- **Owner path in Rust tests is mocked** (no ML-DSA in the SDK 28 test host); real ML-DSA runs on testnet in the demo.
- **Two Cargo workspaces** until OZ releases `stellar-accounts` on soroban-sdk 30.
- An interrupted extra demo run (2026-12-14T23-12-28Z, stopped part-way) left a few funded testnet accounts and
  contracts with no proof file. Harmless.
