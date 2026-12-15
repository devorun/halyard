# HANDOFF

Written 2026-12-15 at the end of session 4 (day 4 done: web panel).
Read `CLAUDE.md`, `docs/2026-12-14-halyard-design.md`, `docs/WEB_PLAN.md` and `docs/SPIKE.md` first.

## Done

- **Day 1–3** (sessions 1–3): ML-DSA-65 owner through an OpenZeppelin smart account, allowlist policy, Ed25519
  agent rules, 46 Rust tests, `packages/client`, demo agent, `npm run demo`, proof archive in `docs/proof/`.
- **Day 4** (session 4), one commit per step, all pushed:
  - A `a2929c4`: `app/` npm workspace (Vite + React + React Router; `/`, `/app` lazy chunk, `/proof`),
    `vercel.json` (SPA rewrite, CSP and security headers), `docs/WEB_PLAN.md`, notices. `packages/client` made
    browser-safe: `bytes.ts` replaces Buffer; `uploadWasm` (file path) and `loadOrCreateOwnerKey` moved to
    `packages/client/src/node.ts`.
  - B `84aeb12`: create a vault in the browser (ML-DSA-65 key + Friendbot fee payer + account deploy from the
    reference wasm hash), migrate XLM, encrypted backup / restore (WebCrypto PBKDF2 600k + AES-256-GCM),
    testnet reachability check.
  - C `0d5427f`: demo agent (Ed25519, generated in the browser), ML-DSA-signed agent rule (minutes → ledgers,
    ≤ 20 G/C recipients, M/W refused), live agent console (✅ / ❌ on-chain via `agent/agent.ts`), status card,
    revoke.
  - D `e83ced4`: Vitest (14 tests), README panel section, `.env.example` `VITE_` settings, no data: URI assets.
- End-to-end panel run on testnet (dev server + browser), all checked on Horizon (`successful` as expected):
  deploy `7cbc1ab8…`, migrate `7ad0976a…`, add rule `103774f4…`, ✅ `8ebd6e49…`, ❌ 15 `9cf03da5…`,
  ❌ 3221 `8db6358f…`, ❌ stolen key `e2500717…`, ❌ 13 `30dd0288…`, revoke `558fda17…`, ❌ 3000 `250af3b7…`.
  Backup → restore in a second tab worked; a wrong password gave the right message.

## Next steps (wait for the owner's brief)

- Landing page (`/`) and proof page (`/proof`, reads `docs/proof/latest.json`, live Horizon check, falls back to
  "testnet data cannot be reached").
- Owner: connect Vercel to the GitHub repo once (free plan, root directory = repo root; `vercel.json` sets
  build and output). Then check the CSP on a Vercel preview deploy.
- Before writing a CAP number for ML-DSA on the site, check it against the CAP text.
- Demo video (then add `https://www.youtube-nocookie.com` to `frame-src`).
- Consider extending the TTL of the shared reference contracts and the account wasm before judging.

## Commands

```sh
# WSL Ubuntu, in ~/halyard
npm install
npm run app:dev -- --host 0.0.0.0 --port 5391   # see "Open issues" for why --host
npm run app:build && npm run preview -w app -- --host 0.0.0.0 --port 4391   # production build + CSP headers
npm run app:test && npm run app:typecheck
npm run test:digest && npm run test:client && npm run typecheck
(cd contracts && cargo test)                    # 5 + 14 + 27
(cd contracts/mldsa-verifier && cargo test)     # 11 + 1
npm run demo / proof:verify / proof:readme      # unchanged from day 3
```

## Open issues

- **WSL networking** here is `virtioproxy`: binding Vite to `127.0.0.1` or `localhost` fails with EADDRINUSE,
  `--host 0.0.0.0` works (and also exposes the dev server on the LAN while it runs).
- **`npm run demo` was not re-run after the client refactor** (it would overwrite `docs/proof/latest.json`).
  Typecheck and unit tests pass. If the demo is re-run, the panel defaults in `app/src/lib/config.ts` still point
  at the 2026-12-14T23-14-26Z reference run; update both together if the reference changes.
- `/app` chunk is ~645 kB (140 kB gzip): Stellar SDK + ML-DSA. The landing chunk does not load it.
- The panel's "old account" is its own temporary fee payer (no wallet connection, by design for day 4).
- `app/.gitkeep` is still there (harmless; removal was left to the owner).
- Day-3 issues still apply: hand-built resources in `submitForced`, policy order decides 3221 vs 15 for the
  stolen-key transfer, mocked ML-DSA in Rust tests, two Cargo workspaces.
