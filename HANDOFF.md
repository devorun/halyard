# HANDOFF

Written 2026-12-15 at the end of session 4 (day 4 done: web panel); updated after day 4.5 (pre-deploy fixes),
after the first Vercel deploy and after day 5 (design, branch `design/site`, PR #1, not merged yet).

**Live site:** https://halyard-stellar.vercel.app (production = `main`).
Read `CLAUDE.md`, `docs/2026-12-14-halyard-design.md`, `docs/WEB_PLAN.md`, `docs/DESIGN.md` and `docs/SPIKE.md` first.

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

- **Day 5** (design, branch `design/site`, PR https://github.com/devorun/halyard/pull/1, waiting for the owner's
  review; merge only on the owner's OK):
  - `0b5eb09` `docs/DESIGN.md`: tokens, type, spacing, radius, motion, components, ASCII sketches.
  - `e6af9f6` design system: `app/src/styles/{tokens,base}.css`, header / footer / skip link in `App.tsx`,
    `site/ui.tsx` (CopyButton, TxHash, AddressId, SectionHead, useReveal); Inter Variable
    (`@fontsource-variable/inter`); `engines.node` = `22.x` (Vercel build log confirms Node 22).
  - `f3e40dd` landing: hero replay of the reference run (`site/TxFeed.tsx`), problem cards (NIST IR 8547 final,
    wording checked against the PDF), sticky diagram (`site/HowItWorks.tsx`), number band, live status
    (`site/LiveStatus.tsx` + `lib/live.ts`: plain fetch, hand-written XDR for the SAC balance, tested against the
    SDK in `lib/site.test.ts`), technical (CAP-87 / CAP-84 checked against the CAP files), honesty, try band.
    Proof data comes from a Vite plugin (`virtual:proof-summary`, `virtual:proof-runs`, built by `lib/proof-runs.ts`).
  - `4fa9f25` `/proof`: tabs (reference / regression / panel e2e), ✅ / ❌ filter (`?filter=rejected`), cards < 1024 px.
  - `4ebaed8` panel restyle (`panel/panel.css`, panel chunk only); "Choose backup file" button over a hidden input.
  - `03423b7` brand: `app/src/brand/symbol.ts` is the one source; `npm run brand:gen` writes the favicon, the
    symbol SVGs and the HTML sources of `og.png` / `apple-touch-icon.png` (PNG = headless Chromium screenshot, see
    the script header). Concept PNG kept unchanged in `assets/brand/source/`; provenance in THIRD_PARTY_NOTICES.
  - Sizes (gzip): landing JS 84.69 kB (placeholder) → 97.50 kB; landing CSS 6.78 kB; `/proof` chunk 8.25 kB;
    panel 139.17 kB + 1.54 kB CSS. Fonts: Inter Variable latin woff2 ~48 kB instead of three static weights.

## Next steps

- Apply the owner's fix list from the PR #1 preview (desktop and mobile), push to `design/site`, re-check the preview.
- After the owner approves: merge PR #1 to `main` (production deploy), then the KONTROL list below on the live site.
- Test every CSP change on a Vercel preview deploy (open a PR) before merging to `main`.
- Post-deploy checks from `docs/WEB_PLAN.md` (KONTROL): private window and mobile, console, every `/proof`
  link, Network tab.
- Demo video (then add `https://www.youtube-nocookie.com` to `frame-src`).
- Consider extending the TTL of the shared reference contracts and the account wasm before judging.

## Commands

```sh
# WSL Ubuntu, in ~/halyard
npm install
npm run app:dev                                 # localhost only; 0.0.0.0 needs the owner's OK (CLAUDE.md)
npm run app:build && npm run preview -w app     # production build + CSP headers (localhost)
npm run config:gen / config:check               # public panel config from docs/proof/latest.json
npm run brand:gen                               # favicon, symbol SVGs, OG / touch-icon HTML from app/src/brand/symbol.ts
npm run app:test && npm run app:typecheck
npm run test:digest && npm run test:client && npm run typecheck
(cd contracts && cargo test)                    # 5 + 14 + 27
(cd contracts/mldsa-verifier && cargo test)     # 11 + 1
npm run demo / proof:verify / proof:readme      # demo rewrites latest.json; then config:gen + proof:readme
npm run demo -- --regression                    # writes only docs/proof/regression-<run id>.json
npm run proof:verify -- docs/proof/panel-e2e-2026-12-15.json
```

## Open issues

- Vercel preview URLs are behind Vercel Authentication (302 to vercel.com/sso): the owner opens them while logged
  in. Changing that setting is the owner's call.
- The landing page's "agent budget left" is 0: the reference run revoked its rule, so no live budget exists to read.
  A live budget would need a vault with an active rule (owner's decision; it means new on-chain actions).
- Local preview: built site served by a small 127.0.0.1-only static server with the vercel.json headers (Vite on
  WSL still cannot bind localhost).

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
