# HANDOFF

Written 2026-12-15 at the end of session 4 (day 4 done: web panel); updated after day 4.5 (pre-deploy fixes)
and after the first Vercel deploy.

**Live site:** https://halyard-stellar.vercel.app (production = `main`).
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

- **Day 4.5** (pre-deploy fixes, no new features), all pushed:
  - `d5b62a1`: public `config/testnet.json` (reference IDs, account wasm hash, RPC / Horizon / Friendbot URLs,
    passphrase) generated from `docs/proof/latest.json` by `npm run config:gen`; `npm run config:check` and a
    Vitest file guard it against `latest.json` and `vercel.json` `connect-src`. `VITE_` = optional overrides; a
    clean clone builds with `env -i` (no variables at all).
  - `d338168`: `npm run demo -- --regression` writes only `docs/proof/regression-<run id>.json`; first regression
    run after the client refactor (`regression-2026-12-15T10-23-00Z.json`) 26/26. Panel e2e record
    `docs/proof/panel-e2e-2026-12-15.json`; `proof:verify` accepts it and checks ❌ error codes via the RPC.
  - `60fe266`: CLAUDE.md rule: no dev server on 0.0.0.0 / no open port without asking the owner.
  - `b73705f`: `docs/WEB_PLAN.md` Vercel root note.
  - `67519d2`: the owner's web plan is now the main text of `docs/WEB_PLAN.md`; the day-4 notes are kept under
    "Ekler" (7 additions, config, panel decisions) and win where they differ from the main text.

- **Vercel** (free Hobby plan, project `halyard-stellar`, team `devorun`): root directory = repo root, build
  and output from `vercel.json`, no environment variables. Connected to `devorun/halyard` on GitHub: every
  push to `main` deploys to production, pull requests get preview deploys. `/`, `/app`, `/proof` return 200
  (SPA rewrite); CSP, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, X-Frame-Options and COOP
  are served as set in `vercel.json`; the panel loads on the live site with no console errors.

## Next steps

- Landing page (`/`) and proof page (`/proof`, reads `docs/proof/latest.json`, live Horizon check, falls back to
  "testnet data cannot be reached").
- Test every CSP change on a Vercel preview deploy (open a PR) before merging to `main`.
- Post-deploy checks from `docs/WEB_PLAN.md` (KONTROL): private window and mobile, console, every `/proof`
  link, Network tab.
- Before writing a CAP number for ML-DSA on the site, check it against the CAP text.
- Demo video (then add `https://www.youtube-nocookie.com` to `frame-src`).
- Consider extending the TTL of the shared reference contracts and the account wasm before judging.

## Commands

```sh
# WSL Ubuntu, in ~/halyard
npm install
npm run app:dev                                 # localhost only; 0.0.0.0 needs the owner's OK (CLAUDE.md)
npm run app:build && npm run preview -w app     # production build + CSP headers (localhost)
npm run config:gen / config:check               # public panel config from docs/proof/latest.json
npm run app:test && npm run app:typecheck
npm run test:digest && npm run test:client && npm run typecheck
(cd contracts && cargo test)                    # 5 + 14 + 27
(cd contracts/mldsa-verifier && cargo test)     # 11 + 1
npm run demo / proof:verify / proof:readme      # demo rewrites latest.json; then config:gen + proof:readme
npm run demo -- --regression                    # writes only docs/proof/regression-<run id>.json
npm run proof:verify -- docs/proof/panel-e2e-2026-12-15.json
```

## Open issues

- Vercel CLI (`npx vercel@69.2.0`, logged in through the browser) is linked in `~/halyard/.vercel/`
  (gitignored). Do not run `vercel deploy` from the working tree: it would upload ignored files such as
  `.secrets/`. Deploys come from GitHub pushes; a manual deploy, if ever needed, goes from a clean
  `git clone` with `.vercel/project.json` copied in. `vercel link` also writes `.env.local` (OIDC token):
  delete it unopened.
- **WSL networking** here is `virtioproxy`: binding Vite to `127.0.0.1` or `localhost` fails with EADDRINUSE,
  only `--host 0.0.0.0` worked on day 4, and that exposes the dev server on the LAN. The CLAUDE.md rule now
  forbids it without the owner's OK: if localhost fails, stop and ask.
- The reference run is still 2026-12-14T23-14-26Z. A plain `npm run demo` replaces it: then run
  `npm run config:gen` (the Vitest config test fails until you do) and `npm run proof:readme`.
- Stolen-key transfer to the attacker: 15 in the reference run and the panel run, 3221 in the regression run;
  the demo accepts either (both policies refuse; which one reports first is not fixed).
- `proof:verify` error-code check depends on the public RPC's retention window (about a week); older
  transactions are reported as "not checked" and Horizon remains the check of record.
- `/app` chunk is ~645 kB (140 kB gzip): Stellar SDK + ML-DSA. The landing chunk does not load it.
- The panel's "old account" is its own temporary fee payer (no wallet connection, by design for day 4).
- `app/.gitkeep` is still there (harmless; removal was left to the owner).
- Day-3 issues still apply: hand-built resources in `submitForced`, policy order decides 3221 vs 15 for the
  stolen-key transfer, mocked ML-DSA in Rust tests, two Cargo workspaces.
