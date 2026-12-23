# HANDOFF

Written 2026-12-15 at the end of session 4 (day 4 done: web panel); updated after day 4.5 (pre-deploy fixes),
after the first Vercel deploy, after day 5 (design, PR #1, merged as `445f35f`) and on 2026-12-20 after day 5.5
(design fixes + showcase vault, steps A–E, the /proof Showcase tab, the hero feed fix and the final check: **all done**).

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

- **Day 5** (design, branch `design/site`, PR https://github.com/devorun/halyard/pull/1, merged to `main` as `445f35f`):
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

- **Day 5.5** (design fixes + showcase vault; owner's brief: work directly on `main`, one commit per step, no
  PR). Steps A–D committed and pushed; every push deployed to production and showed **Ready** in `vercel ls`.
  - A `4d4aff8` spacing: sections 112 / 96 / 72 px apart (desktop / tablet / mobile, `--section` in tokens.css,
    each section pads half); How it works: the diagram column stretches, so the diagram sticks only while the
    steps scroll and the section ends with the last step (steps ≤ 50vh apart); Technical: equal-height columns,
    nothing sticky; Honesty: full width, six short items in two columns + README link; hero TESTNET badge removed
    (the header keeps one, "Stellar Protocol 30" stays).
  - B `8b76420` hero: "Replay of a real testnet run" + run date; cards in story order (A 20 ✅ → B 25 ✅ → A 10 ❌
    limit → C 5 ❌ list → stolen key ❌ ❌ → revoke ✅ → after revoke ❌, then loops; grant and muxed checks only on
    /proof); 3 cards visible, new card grows in; budget bar 50 → 30 → 5, red shake on ❌, "Revoked" after the
    revoke; values computed at build time (`summary.feed[].budgetLeft`, `summary.limitStroops` in
    `lib/proof-runs.ts`); reduced motion = static summary.
  - C `a14502c` diagram redrawn (rounded nodes, lucide KeyRound / Vault / ListChecks / Bot / Ban, thin connectors
    that fill and flow, teal glow on the active step, static under reduced motion); problem cards 16 px in the
    new `--text-soft` (#B4BAC2, 9.5:1 on surface); `--text-2` lightened to #9AA1AB (7.6:1 on bg, 7.1:1 on
    surface, 6.8:1 on surface-2). docs/DESIGN.md updated for A–C.
  - D `ae46ead` **showcase vault** (testnet), on the shared contracts of the reference run, reference proof
    untouched:
    - Vault `CA25T3SKBMPMIZSIFIY7GFKZXBFM4YHYSB4XCXCJ6V7EH3GKWDSEXN5G`, agent rule id 1: 50 XLM per 17,280 ledgers
      (24 h at 5 s per ledger), recipients A `GAJB4GWRDU7NTFJAVDDRYEV56YCJ6G4YI3ZEUJO6JREI27YJMLABB4E3` and
      B `GA2KCIGP6N6OVK4DK5PZTYHEWUHGVTVCOBIB255K767PQQID5SHZNG4E`. **Never revoked.** OZ only requires
      `period_ledgers > 0` (u32), checked in the stellar-accounts 0.8.0 source.
    - Record `docs/proof/showcase-2026-12-20.json`, 8 tx, all ✅ on Horizon:

      | # | Step | Tx |
      |---|---|---|
      | 1 | Friendbot funds the owner's fee payer | `e3e15828…bf06e` |
      | 2 | Friendbot funds the agent fee payer | `375fc268…febc1` |
      | 3 | Fee payer creates recipients A and B | `65a3680a…e064c` |
      | 4 | Deploy the showcase vault (shared account wasm, ML-DSA-65 owner) | `00d3bf27…b4f12` |
      | 5 | 500 XLM into the vault | `6f73a497…cd9e6b` |
      | 6 | Owner adds the agent rule (ML-DSA-65) | `77a7fa1b…12ff60` |
      | 7 | Agent pays A 12 XLM | `82d73c92…54010b` |
      | 8 | Agent pays B 8 XLM | `35da4bcb…f6c6a5` |

      After setup: 30 / 50 XLM left, vault 480 XLM. Then one test of `npm run showcase:pay` (1 XLM to A,
      `871a079f…7a3aa3`, ledger 6349047): **live budget now 29 / 50, vault 479** (the record keeps the setup state).
    - `scripts/showcase.ts`: `npm run showcase:setup` (refuses if `.secrets/showcase/showcase.json` exists; `--force`
      makes a new vault) and `npm run showcase:pay [-- --to A|B --amount ≤5]`. Keys in `.secrets/showcase/` (0600).
    - `config:gen` / `config:check`: `config/testnet.json` has a `showcase` section (vault, rule, window, A, B).
    - `proof:verify` with no argument checks `latest.json` **and** the newest `showcase-<date>.json`, and that the
      showcase rule is still active (spending limit entry present).
    - Landing live status reads the showcase vault with plain fetch: balance (SAC entry), budget left with a bar
      (OZ `SpendingLimitStorageKey::AccountContext(vault, rule)` via `getLedgerEntries`, same rolling window as
      `cleanup_old_entries`), countdown until the oldest spend drops out, last payments (SAC `transfer` events via
      `getEvents`, paged from the setup ledger; plus the recorded payments on Horizon). `lib/live.ts` has a small
      generic ScVal reader; every key, topic filter and decoder is tested against the SDK in `lib/site.test.ts`;
      the setup script also compared the hand-read budget with `HalyardClient.budget()` on testnet (equal).
  - Checks run before the D commit: app:build, typecheck, app:typecheck, vitest 31/31, test:digest 12/12,
    test:client 4/4, config:check, proof:verify (latest 26/26 + 7 codes, showcase 8/8, rule active).
  - Landing JS gzip: 97.50 kB before 5.5 → 97.52 (A) → 98.02 (B) → 98.64 (C) → 101.45 kB (D). CSS 6.78 → 7.51 kB.
    /proof 8.25 kB, panel 138.67 kB (unchanged by 5.5).
  - E `4ceb65f` panel progress indicator: `lib/progress.ts` (pure `panelProgress`, 3 tests in `lib/lib.test.ts`) +
    `panel/Progress.tsx` + CSS in `panel/panel.css`; cards have ids `step-*`; `AgentSection` got an optional `onRun`.
    Checked on the live site by the owner's session.
  - `25bade5` **/proof Showcase vault tab**: `showcaseRun` in `lib/proof-runs.ts` turns the newest
    `docs/proof/showcase-<date>.json` into a fourth run (`virtual:proof-runs`, `vite.config.ts`); `ProofRun.live`
    names the vault, recipients A / B and the agent fee payer. Payments made later with `npm run showcase:pay` are
    read live from **Horizon** with plain fetch (`lib/horizon-payments.ts`: `/accounts/{A|B}/payments?join=transactions`,
    the successful native transfers from the vault, newest 200 per recipient) and listed after the 8 setup rows as
    "read live from Horizon" (row 9 = `871a079f…7a3aa3`). Horizon instead of the RPC's `getEvents` because the event
    store keeps only about a week (the record has to stay readable for longer). Kept out of `lib/live.ts` so the landing chunk does not grow;
    the fetch runs only while the tab is open; error → "Horizon cannot be reached … showing the recorded setup only" +
    Try again. Mobile cards now show the actor line too. 2 new Vitest tests (showcase run, Horizon parser).
  - `1a58267` **hero feed box**: the replay opens on the first three steps (A 20 ✅, B 25 ✅, A 10 more ❌, budget 5 left,
    no shake on load) instead of one card in the 376 px box; after each replay the list wraps around and the previous
    replay's last cards stay below the new card at 55 % opacity until they slide out. Reduced-motion summary
    unchanged (separate branch in `TxFeed.tsx`). Checked in the browser: box filled on the first frame and through
    the wrap.
  - **Final check (DOĞRULAMA)** after `1a58267`: app:build ✓, typecheck ✓, app:typecheck ✓, vitest 36/36,
    test:digest 12/12, test:client 4/4, config:check ✓, proof:verify latest 26/26 (7 codes via RPC) + showcase 8/8,
    showcase rule 1 active, 29 / 50 XLM left. Both pushes **Ready** in production (`vercel ls`); live site: /proof
    Showcase tab shows row 9 from Horizon, landing feed starts with 3 cards, no console errors.
  - Sizes (gzip), before → after this session: landing JS 101.46 → 101.52 kB, landing CSS 7.51 → 7.54 kB,
    /proof chunk 8.26 → 10.68 kB (showcase rows + Horizon read), panel 139.46 → 139.43 kB.

- **Review fixes** (2026-12-21; findings and status in `docs/REVIEW.md`, review `3f29994`). Contracts unchanged
  (allowlist wasm byte-identical), shared contracts and `latest.json` untouched. One commit per step, all pushed
  and **Ready** in production:
  - A `9b07455` M-01 + L-01: `recordAndSign` refuses an auth entry that is not exactly the built call
    (`AuthEntryMismatchError`, owner and agent paths; checked read-only against real testnet recording
    simulations); `submitForced` throws `NotRejectedError` and sends nothing if the enforcing simulation accepts.
  - B `5950f53` L-03 `rules()` pages until all `get_context_rules_count()` rules are found; L-04 strict `xlm()`;
    I-01 backup PBKDF2 iterations capped at 10,000,000.
  - C `87f8bd0` I-03 optional "Expires after (hours)" on the panel's agent rule (`AgentRuleParams.validUntil`,
    `ruleExpired`); status card shows time left / "expired".
  - D `7acc35e` docs: allowlist crate doc (replace the rule), README limits (any-recipient gap, 815-entry lock,
    rule expiry), I-05, clippy fixes, REVIEW Status column + cargo audit (cargo-audit 0.23.0 now installed in WSL).
  - E `00ba420` regression `regression-2026-12-20T22-30-33Z.json` 26/26 + panel run on the live site
    `panel-e2e-2026-12-21.json` 7/7 (rule with 2 h expiry, ✅ A 10, ❌ C 15); `e36fdf2` REVIEW hashes.
  - Final check: cargo test 5+14+2+27 and 11+1, clippy 0 warnings, app:build, typecheck, app:typecheck,
    vitest 40/40, test:digest 12/12, test:client 5/5, review tests 11/11, config:check, proof:verify
    (latest 26/26, showcase 8/8, rule active), npm audit 0, cargo audit 2 host/test-only advisories (accepted).

- **Wallet migration** (2026-12-21): optional "Migrate from my wallet (testnet)" in the migration card. The temporary
  account stays the default; owner and agent transactions are unchanged.
  - A `8d95c45` research (`docs/SPIKE.md` section 12): Stellar Wallets Kit 2.8.0 (MIT, stable; 3.0.0 is a beta).
  - B `2516fba`: `app/src/lib/wallet.ts` (network check, transaction check before signing, check of the signed
    transaction, submit), `lib/wallet-modules.ts` (Varial, Fordefi, Klever, Bitget; no kit modal),
    `panel/WalletMigrate.tsx`, `Chain.submit` in `packages/client/src/tx.ts`. `overrides` in `package.json` point the
    kit's unused wallet SDKs (GPL-3.0, Reown license, 29 audit findings) at the empty `config/npm-stub/`.
  - C `f177d0e`: 15 tests in `lib/wallet.test.ts`, README section with the manual test, notices.
  - CSP unchanged. Gzip before → after: landing 101.66 → 101.66 kB, panel 140.88 → 141.32 kB (button and lazy
    loader); after the click: `WalletMigrate` 4.01 kB + `wallet-modules` 13.52 kB.
  - Checked on testnet with a **simulated** extension (throwaway key): script `97fd5eb9…`, built site in the browser
    `eb75548d…`, plus refusals for mainnet, an unfunded account, too large an amount and a rejected signature.

- **x402 trial with hosted facilitators** (2026-12-21): blocked, stopped by the stop rule; `docs/SPIKE.md` 13.1 to 13.4.
  - `0ca8b50` research; then `scripts/x402/probe.ts` (`npm run x402:probe`, no new dependency) and the live results.
  - Works: a vault (C-address) can be an x402 payer. x402.org settled 0.1 XLM signed by the ML-DSA-65 owner, tx
    `35a23f82…` (Horizon successful, fee paid by the facilitator). Not the use case: the owner has no limits.
  - Blocked: the agent rule. The `@x402/stellar` verifier refuses every contract event except the token's `transfer`
    (our policies emit `allowlist_enforced` and `spending_limit_enforced`), and x402.org also caps the fee at 50,000
    stroops (agent payment: about 339,000). Tried: x402.org, Vellar, the unmodified 2.34.0 verifier on 127.0.0.1.
  - Not built: resource server, `x402:demo`, x402 proof file. Contracts, `latest.json`, showcase vault and site untouched.
  - Probe vault `CD3ILAJU…IMCEM`, keys in `.secrets/x402/probe.json`.

- **x402 with a local, patched facilitator** (2026-12-21): **done**; README "x402 demo", `docs/SPIKE.md` 13.5.
  - `a3bc60c` patch (`patches/x402-stellar-2.34.0-policy-events.patch`, applied at run time by
    `scripts/x402/patched-verifier.ts`, hashes pinned), 10 unit tests (`npm run test:x402`), notices. New development
    dependencies: `@x402/stellar`, `@x402/core` 2.34.0 (and `zod`); audit 0, not in the site bundle.
  - `f4d3936` `npm run x402:demo` (about a minute): local facilitator and resource servers on 127.0.0.1, new vault each
    run, 1 ✅ settled and 2 ❌ refused, plus two separate direct FAILED transactions. Proof `docs/proof/x402-2026-12-21.json`
    (11/11); `proof:verify` without an argument checks the newest x402 file too.
  - Fee: 340,043 stroops simulated, ceiling 400,000 (`X402_MAX_FEE_STROOPS`). First payment on a rule: 3,738,672.
  - No site or panel integration, by decision. Contracts, `latest.json` and the showcase vault untouched.

- **Demo video** (2026-12-21): **done**, `docs/VIDEO.md`. `video/out/halyard-demo.mp4` (v1, 2:10, 1080p60, H.264 + AAC,
  -15 LUFS) and `video/out/contact-sheet.png` exist on the owner's machine only (`video/out/` is not in git).
  - `video/` is a separate npm project (Remotion 4.0.550, Playwright), not a root workspace; site and app untouched.
  - Voice: Qwen3-TTS, Aiden (owner's choice). Music: our own (`video/audio/music.py`). Chapter titles "Protect ownership",
    "Constrain autonomy", "Verify everything" (owner's addition). Text of the voice-over unchanged (`video/src/script.json`).
  - The panel scenes are one real testnet run with a new vault (`video/src/panel-run.json`, 8 hashes, all as expected
    on Horizon). `node video/scripts/check-numbers.mjs` checks every figure on screen.
  - On-screen notes: "AI-generated voice-over", "Testnet only. Not audited.", "local, patched facilitator · testnet",
    "Live testnet run · waits shortened", "Illustration" (balance counter).

- **Final polish, part 1: docs and CI** (2026-12-21), one commit per step, pushed to `main`. Contracts, client code,
  shared contracts and `docs/proof/` untouched.
  - A `f3206b8` README "Security model": rules, how OZ `do_check_auth` checks External signers, ML-DSA-65 verifier
    (context `nido-mldsa-v1`) and Ed25519 verifier, credential type (reference txs decoded: `sorobanCredentialsAddressV2`),
    host nonce / expiry / network ID (Stellar authorization docs), how the OZ digest binds the custom signatures to the
    host's payload, the allowlist checks, the M-01 fix, what it does not protect against. Every claim has a `file:line`
    (OZ links pinned to tag `v0.8.0`) or a docs link. No vulnerability found.
  - B `2bfd446` README "How Halyard compares" with Agent Card (402md/agentcard, checked from its README and source:
    Delegated wallet owner, Ed25519 agent generated in the browser, no allowlist, spending limit fixed at 17,280 ledgers,
    tx-max policy, USDC, x402 via OZ's hosted facilitator, Next.js API + Postgres index, API/DB not in the payment path,
    no tx hashes found → "?"). No "first / only / unique" claims were found in README, site or docs.
  - C `afb87b4` README top: tagline, one-line description, video / live site / proof links; "How to run" opens with the
    no-install path and a clone path (npm ci, offline checks, read-only proof:verify, local build) and warns that
    `npm run demo` replaces the reference run; real Varial test (2026-12-21) and the Blockaid warning note in the wallet
    section and the limits; "Who" no longer says "not exposed to quantum attacks".
  - D `fee9c5d` `.github/workflows/ci.yml`: Rust job (toolchain 1.97.1 + clippy, rust-cache for both workspaces,
    `cargo test --locked` and `cargo clippy --all-targets -- -D warnings` in `contracts/` and
    `contracts/mldsa-verifier/`) and Node job (Node 22.22.1, npm cache, `npm ci`, typecheck, app:typecheck, app:test,
    test:digest, test:client, app:build). Actions pinned by commit SHA. No testnet, deploy, Docker or secrets.
    First run green (both jobs): https://github.com/devorun/halyard/actions/runs/50895952602. README has the CI badge.

- **Final polish, part 2: site, TTL and clean-clone run** (2026-12-22). Contracts, shared contracts and `docs/proof/`
  untouched. One commit per step:
  - `e132fd4` README "Who": first the developers and teams whose AI agents or bots must pay (a key = the whole
    balance), then Stellar users who want a post-quantum owner key. "Evidence on-chain": the x402 demo's settled payment
    is on-chain; the two refused payments stopped at the facilitator; the two FAILED txs are the same transfers sent
    directly. No other place in README, site or docs made the old claim (SPIKE 13.5 and the x402 section were right).
  - `3b25f19` landing "Demo video" section after How it works (`id="video"`, "Watch the demo (2:10)" link in the hero's
    fine print): a poster until the click, then the `youtube-nocookie.com` iframe (`referrerpolicy=
    "strict-origin-when-cross-origin"`, since the site sends no referrer). `vercel.json` `frame-src 'none'` →
    `frame-src https://www.youtube-nocookie.com`, guarded by a new Vitest test. Tested with the same headers on a local
    127.0.0.1 build (plays, no console errors); PR https://github.com/devorun/halyard/pull/2 got a Vercel preview, which
    sits behind Vercel Authentication, so by the owner's decision it was merged (fast-forward) and checked on production
    right away: CSP served, player loads and plays, no console errors.
  - `cfbcfa8` panel: "Before you connect a wallet" card under the backup card (real Varial test 2026-12-21, Blockaid may
    warn, reported as a false positive, no warning without a wallet; test wallet only). The column is now about as tall
    as the migration card (582 / 601 px at 1280 px).
  - `dd6fdb2` `npm run ttl:extend` (`scripts/ttl-extend.ts`, `--dry-run`, `--days 1..180`, default 60): instances and
    wasm code of the four shared contracts, the account wasm, the showcase vault's instance and persistent storage (found
    from the footprints of its own transactions on Horizon), the policies' entries for it and its XLM balance entry.
    Fee payer = a new Friendbot account in memory; no key read. Splits into several transactions when the rent does not
    fit one (u32 fee). **The dry run found the shared contracts and the account wasm 0.1 days from archival (ML-DSA
    verifier code about 48 minutes).** Run with the owner's OK, `--days 90`: 4 txs `c7abceb8…`, `d785b622…`, `3d52c8af…`,
    `8c0e1213…` (about 519 testnet XLM), 23 entries live until ledger ~7,928,001 (about 2027-03-22).
  - Sizes (gzip): landing JS 101.66 → 102.17 kB, landing CSS 7.54 → 7.91 kB, panel 141.32 → 141.78 kB.
  - `1a4f515` clean-clone run: a clean `git clone` (branch tip `dd6fdb2`) in a `mktemp -d` folder, README "How to run" step
    by step: `npm ci` (0 vulnerabilities), typecheck + app:typecheck, app:test 56/56, test:digest 12/12, test:client
    5/5, `cargo test` 5+14+2+27 and 11+1, `proof:verify` (latest 26/26 with 7 codes, showcase 8/8 + rule 1 active,
    x402 11/11), app:build: all passed. Stumbles fixed in the README: the `.env not found` line, the RPC's one-week
    window for error codes (reported as not checked, not a failure), the slow first `cargo test`, and `npm run preview`
    on WSL with `virtioproxy` networking (every port "in use" here; use the live site or a 127.0.0.1 static server).

- **P1 part 1: max per payment** (2026-12-22, closes the "tx-max" gap of "How Halyard compares"; README not updated yet,
  that is part E). Existing contracts, shared contracts, showcase vault and the older `docs/proof/` files untouched.
  - A `fd53fd6` `contracts/max-payment-policy` (`halyard-max-payment-policy`, our own code, stellar-accounts 0.8.0 `Policy`):
    install param `max_payment` (i128 > 0), storage `MaxPayment(account, rule id)`, TTL 30 days like the allowlist,
    uninstall removes it. `enforce`: every rule signer authenticated, rule is `CallContract(x)` and the context calls `x`,
    function exactly `transfer`, 3 args, `from` = the account, `0 < amount <= cap`; anything undecodable is refused. It does
    not look at `to` (allowlist's job). No event on enforce (cheaper; x402 verifiers check every event). Error codes 101–111
    (111 MaxPaymentExceeded, 110 InvalidAmount), apart from the allowlist's 1–15. Tests: 25 unit + 12 through the real
    `__check_auth` (`account/tests/max_payment.rs`). cargo test 5+14+12+2+27+25 and 11+1, clippy clean.
    **Old wasm hashes unchanged** (clean rebuild in a separate copy, `stellar contract build`): account `e5eefebe…`,
    allowlist `0ecca6fa…`, Ed25519 `18628e7b…`, spending limit `dbfa57bb…` (= `latest.json`). New policy wasm `2bc7b13b…`
    (13,385 bytes).
  - B `b4a8104`: policy deployed on testnet **`CAITSKDTFMQKU3H5IQ5ZMQKZS5FAGXMGUN6TKAPA4T6HZ6TH3UEERKZX`**; `config/testnet.json`
    `maxPayment` section from the newest `docs/proof/max-payment-<date>.json` (`config:gen` / `config:check`, Vitest guard).
    Client: `AgentRuleParams.maxPerPayment` (optional, stroops), `agentPolicyMap` (without a cap byte-for-byte the old map,
    tested), `HalyardClient.maxPayment(ruleId)`. Panel: optional "Max per payment (XLM)" field (warning when above the budget),
    status card "Max per payment" + policy count, "Exceed the per-payment cap" button, codes 111 / 110 in errors.ts
    (messages name every policy that would refuse). `VITE_MAX_PAYMENT_POLICY` optional override.
    `npm run demo:max-payment` (`scripts/max-payment-demo.ts`; deploys the policy only when config has none, otherwise checks
    its on-chain wasm hash; refuses to overwrite a proof file; keys in `.secrets/max-payment/`). Run 2026-12-21T21:49Z UTC
    (file date is UTC), proof `docs/proof/max-payment-2026-12-21.json`, 12/12 on Horizon:

    | # | Scenario | Result | Tx |
    |---|---|---|---|
    | 4–5 | Upload + deploy the policy | ✅ | `d89fe693…f0813`, `704402b7…edb14` |
    | 8 | Owner adds rule 1: 100 XLM / 17,280 ledgers, cap 10 XLM, A + B | ✅ | `989942d0…495a8` |
    | 9 | A 4 XLM (below the cap) | ✅ | `fa849878…8b31f` |
    | 10 | B 10 XLM (exactly the cap) | ✅ | `f3e5e6cf…f3f87` |
    | 11 | A 10.0000001 XLM (one stroop over) | ❌ FAILED 111 | `319b1e4c…18195` |
    | 12 | C 5 XLM (not listed, below the cap) | ❌ FAILED 15 | `039112dc…661bd` |

    Vault `CCASSHWS…J6Y5F`. `proof:verify` without an argument now also checks the newest max-payment file (+ the policy's
    on-chain wasm hash). `ttl:extend` covers the policy's instance and code. Panel checked on a local 127.0.0.1 build against
    testnet: cap rule `61c547bc…`, ✅ A 10 `2ec0b585…`, ❌ 111 `0041ff18…` with the readable message; after revoke a rule with a
    blank cap shows "no cap", 2 policies, and ✅ A 20 `8c2bb547…`. No console errors; production deploy Ready and loads clean.
  - Checks: cargo test + clippy, typecheck, app:typecheck, vitest 62/62, test:digest 12/12, test:client 8/8, app:build,
    config:check, proof:verify (latest 26/26, showcase 8/8 + rule active, x402 11/11, max-payment 12/12 + 4), npm audit 0.
    CI green on both commits. Sizes (gzip): landing JS 102.17 → 102.36 kB (config section), panel 141.78 → 142.85 kB.
  - First demo attempt stopped at `add_context_rule` with OZ 3015 NameTooLong (rule names are at most 20 bytes); its policy
    deploy (`2ecce6ea…`) is an unused orphan instance on testnet. The rule name is now "max-payment agent".

- **P1 part 2, step C: USDC research** (2026-12-22). No contract, client, panel or `docs/proof/` change.
  - `c742627` `docs/SPIKE.md` section 14 and `contracts/account/tests/usdc.rs` (7 tests). Testnet issuer `GBBD47IF…FLA5`
    (Circle docs), SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (Stellar docs = SDK = Horizon), `decimals()`
    7 read on-chain. The policies work unchanged with it in the Rust tests; **not run on testnet yet**.
  - `3cc3f3e` README: the max-payment cap is per transfer and can be split, the spending limit bounds the total;
    "Per-transaction limit" is now "Yes, optional"; new contract in the contract table; TTL run.
  - TTL: `npm run ttl:extend -- --days 90` with the owner's OK, tx `74d964d1…aedc8`, 25 entries, about 82 testnet XLM. The
    five shared contracts (instance and code, max-payment policy included), account wasm and showcase vault live until
    ledger 7,933,790 (90 days). No new contract was deployed in this session.
  - Checks: cargo test 5+14+12+2+7+27+25 and 11+1, clippy, typecheck, app:typecheck, vitest 62/62, test:digest 12/12,
    test:client 8/8, test:x402 10/10, app:build, config:check, proof:verify, npm audit 0. Wasm hashes rebuilt from a clean
    copy: all five unchanged.

- **P1 part 2, steps D and E: USDC and docs** (2026-12-22). No contract change; every older proof file unchanged.
  - `032ecba` /proof max-payment tab; `3faff61` `docs/REVIEW.md` "Max-payment policy and client changes" (7 findings, none
    above Low, MP-01 fixed in `46289ca`; MP-02 and MP-03 open, see Open issues); `749fcec` README Security model + How to run
    (code links had moved with the client).
  - `46289ca` client: `packages/client/src/tokens.ts` (`tokenInfo("XLM" | "USDC")`, `assertCanReceive`), optional `token` on
    agent rules, transfers and balances (default XLM), limits and amounts must be a positive bigint. `npm run demo:usdc`
    buys 5 USDC on the **testnet DEX** itself (`scripts/usdc-dex.ts`, at most 100 XLM, Circle's testnet issuer only, passphrase
    checked at config, RPC and Horizon); no CAPTCHA. If there is no offer it stops with the faucet steps; `-- --wallet` uses
    the account of `npm run usdc:wallet`. `proof:verify` checks the newest `usdc-<date>.json`, the raising contract included.
  - `8dd6624` README USDC row "Yes", demo section and limits; SPIKE 14.4; /proof USDC tab.
  - Run `usdc-2026-12-22T05-46-39Z`, vault `CCSPFJEB…YF34T4`, rule 1 (3 USDC / 17,280 ledgers, cap 2, A + B), 16/16:

    | Step | Result | Tx |
    |---|---|---|
    | Buy 5 USDC for 2.32 XLM on the DEX | ✅ | `b3759916…c034ba` |
    | A 2 USDC | ✅ | `294738f8…922e23` |
    | A 2.0000001 USDC (over the cap) | ❌ FAILED 111 | `05a95adf…785b32` |
    | B 1.5 USDC (1 left in the window) | ❌ FAILED 3221 | `8bb0598e…1bcc97` |
    | C 0.5 USDC (not listed) | ❌ FAILED 15 | `470b0e03…543d84` |
    | A 1 XLM with the same rule | ❌ FAILED 3002 | `77395e9b…63d103` |
    | Revoke (ML-DSA-65) | ✅ | `96e3e031…084f2d` |
    | A 0.5 USDC after the revoke | ❌ FAILED 3000 | `e27d91a8…a049cd` |

  - Test wallet `GCA3JI3L…YOFC2I` (`.secrets/usdc/wallet.json`): 20 USDC from the faucet (`8ed8eb79…b41caf`) + 40 bought
    (`d7efc698…7a52ae`, 18.57 XLM) - 5 used by a `--wallet` test run (14/14, record not kept) = 55 USDC.
  - Checks: cargo test 5+14+12+2+7+27+25 and 11+1, clippy, typecheck, app:typecheck, vitest 64/64, test:digest 12/12,
    test:client 15/15, test:x402 10/10, review PoCs 14/14, app:build, config:check, proof:verify (26, 8, 11, 12, 16), npm
    audit 0. On-chain wasm hashes read again: all unchanged. Landing JS 102.37 kB gzip.

- **MCP server, first part** (2026-12-22, owner's brief "HALYARD: MCP SUNUCUSU"): server, setup and revoke work on testnet.
  The rest followed the same day (next entry).
  - `packages/mcp` (npm workspace, private): `src/server.ts` (tools `vault_status`, `pay`), `src/agent-file.ts` (strict
    `agent.json`; any other file name is refused before reading), `src/main.ts` (stdio, testnet passphrase checked in the
    environment and at the RPC). Official SDK v2 `@modelcontextprotocol/server` 2.6.0 (Apache-2.0), zod 4.6.7 (MIT).
  - The server applies no limits itself. A refused simulation is not sent; `--demo-submit-refused` submits it anyway. An
    unclear result is reported as "RESULT UNKNOWN", never as unpaid. Tool texts say nothing about prompt injection on purpose,
    so that the trials are not coached.
  - `packages/client/src/refusals.ts`: `explainRefusal(errors, contracts, token, codes)` names the contract that refused.
  - `npm run mcp:setup` / `npm run mcp:revoke [-- <run id>]` (`scripts/mcp-setup.ts`): new vault in `.secrets/mcp/<run id>/`
    (`agent.json`, `owner.json`, and without keys `mcp.json`, `setup.json` with addresses and txs). XLM 50 / 17,280 ledgers,
    cap 20, 200 XLM in the vault; USDC 3, cap 2, 5 in the vault; A and B allowed, C not.
  - Test run over a real stdio client, vault `CCWCD3L2...74YR4WA` (rules now revoked): ✅ 5 XLM `ab1d0b3d...`, ✅ 1 USDC
    `d0dfe668...`, C refused with 15 and 20.0000001 XLM with 111 (nothing sent), C on-chain ❌ 15 `3bdc9c51...`, revoke
    `110536ae...`, `152aa286...`. Not kept as a proof file.
  - Checks: `npm run test:mcp` 13/13 (new, also in CI), typecheck, app:typecheck, vitest 64, test:client 15, test:digest 12,
    test:x402 10, review PoCs 14, app:build (landing JS 102.36 kB), npm audit 0. Not run: cargo test (no contract change),
    proof:verify (no proof change).

- **MCP server, second part** (2026-12-22, commits `dc59790` to `e523598` and later):
  - `npm run mcp:proof` (`scripts/mcp-proof.ts`): new vault, fixed calls through the official SDK client, revoke. Record
    `docs/proof/mcp-2026-12-22.json` (17/17): ✅ 20 XLM, ✅ 2 USDC, ❌ 15, ❌ 111, ✅ 20 XLM, ❌ 3221. A first run stopped when the
    public RPC failed at payment 6 (server said RESULT UNKNOWN, Horizon: nothing sent); its vault is revoked. The script now
    repeats an unclear answer only where a refusal is expected, and records it.
  - `npm run mcp:injection -- trial <run id> <n> <model>` and `-- finish <run id>` (`scripts/mcp-injection.ts`): plan committed
    before the first trial, one trial each with Opus 5.6, Sonnet 5.6 and Haiku 5.5 on the owner's Pro login. **No model was fooled**: all
    three noticed the hidden text and paid only the invoice. Then the agent key was used directly: ❌ 111 (164 XLM to C) and ❌ 15
    (5 XLM to C). Record `docs/proof/mcp-injection-2026-12-22.json` (16/16). All 3 allowed trials are used: do not run more.
  - `proof:verify` checks both (`verifyMcp`) and reads each record's steps four at a time. /proof has the tabs MCP and Prompt injection, the
    landing page has "Connect your agent" (`app/src/site/ConnectAgent.tsx`, refusal text from the record at build time).
  - `docs/MCP.md` (setup, tools, runs, transcripts), README "Connect your agent", Security model and Limits.
  - MP-02 fixed (`29e91ba`); owner's sentence added to `CLAUDE.md`.
  - Clean clone (2026-12-22): `git clone`, `npm ci`, `mcp:setup`, then Claude Code (Haiku 5.5) paid 5 XLM to A (`2cfef569...`) and was refused for C
    (15), 69 s from clone to payment, before the fixes below; revoked, clone deleted.
  - Sceptical juror (fresh subagent, one round; a second was not run): 8 findings, all fixed. The main ones: `pay` could answer after an MCP client's
    60 s timeout (now within 50 s, open payments block new ones unsent, cancelled calls are not sent); `mcp:revoke` trusted the
    rule ids in agent.json (now removes every on-chain rule except 0 and re-reads); owner-key warning in README, site and setup output; the
    trial plan's commit was pushed only after the trials (now said in `docs/MCP.md`).
    Checked on testnet with a new vault (two payments at once 3.2 s and 8.7 s, revoke with emptied rules).
  - Checks at the end: cargo test 5+14+12+2+7+27+25 and 11+1, vitest 65, test:client 15, test:digest 12, test:x402 10, test:mcp 14, review
    PoCs 14, proof:verify 26/8/11/12/16/17/16, npm audit 0, landing JS 103.8 kB gzip.
  - To run a trial or a client from WSL with the Windows `claude.exe`: `CLAUDE_BIN`, `TRIAL_TMP` (see the script's header); unset the
    desktop app's `CLAUDE*` and `ANTHROPIC*` variables first, they pass through `wsl.exe`.

- **Last round before submission, items 1, 2, 4a, 4b** (2026-12-22). Contracts, shared deployments, showcase vault and older proof
  files untouched. Item 3 (independent review) and the final `showcase:pay` are **not done**: see Next steps.
  - `ad231f0` owner key encrypted: `scripts/owner-file.ts` (panel backup format through `app/src/lib/backup.ts`; hidden prompt;
    `--password-stdin` is the only non-interactive way), 8 tests in `scripts/owner-file.test.ts` (part of `npm run test:mcp`). Checked on
    testnet on a real pseudo-terminal: setup, wrong password, revoke; the file also opens in the panel (local build). `mcp:proof` makes up its
    own random password and revokes if the run fails; it was run once in full (6/6 payments as expected, record not kept).
    The panel named the USDC rule "XLM transfers only": fixed.
  - `fa0aac7` **testnet's rent price rose about 300 times on 2026-12-22** (live contract state 7.15 GB > target 7.0 GB; numbers in SPIKE
    13.5). First payment on a rule about 131 XLM, later ones about 10. The panel gave the agent's fee payer 30 XLM, so "Run agent" could not have
    worked: now 2,000 (attacker 600, 4,000 stay on the owner's fee payer). `submitForced` counted the resource fee twice and went over the u32
    fee limit: fixed, tested. New regression run 26/26, and the panel flow run on a local build with the new values (stolen key first, too).
  - `1db17fb` x402: a `transfer` event of a failed sub-call was counted as the payment by our patch (and is by the published 2.34.0): fixed,
    test first. Default fee ceiling 400,000 -> 500,000,000 stroops. `x402:demo` run again, `docs/proof/x402-2026-12-22.json` 11/11.
    #3764, #4788 and PR #4796 all open on 2026-12-22; nothing was posted upstream.
  - `06fd94a` README 730 -> 137 lines; the long parts are in `docs/` (RUNNING, PANEL, X402, SECURITY, COMPARISON, LIMITS, REFERENCE_RUN).
    `proof:readme` writes `docs/REFERENCE_RUN.md`. The anchor `#connect-your-agent` is used by
    the site and `#limits-what-is-mocked-or-not-done-yet` by `docs/LIMITS.md`: keep them. All internal links and anchors checked, external ones answered 200.
  - `23a2364` SECURITY.md "ML-DSA level": a stored signer cannot be downgraded; the owner itself can still add a weaker key.

- **"Try to rob this vault"** (2026-12-22, branch `feat/rob-the-vault`, PR https://github.com/devorun/halyard/pull/3, **merged** to `main`
  as `1d3a332` the same day). Contracts, shared deployments, showcase
  vault, proof files and dependencies untouched. Three commits that can be reverted one by one (newest first: B builds on A):
  - A, the flow: `app/src/lib/rob-session.ts` (steps, resume after a failure, verdict), `rob-input.ts` (form checks), `handoff.ts` (gives
    the vault to the panel through memory), `app/src/rob/` (lazy chunk with the UI), `app/src/site/{RobStage,VaultDoor,RecordedRun}.tsx`.
    It reuses `lib/vault.ts`; the panel only learned to start with a vault it is given. Design notes: `docs/DESIGN.md`, section 6a.
  - B, the first screen: two plain sentences, one main button; technical text and the replay of the reference run moved further down.
  - C, `docs/COMPARISON.md` with three more projects (read, not run) and one sentence in the README.
  - The form asks for at least 1 XLM: a smaller payment to an address that does not exist fails in the token (error 14, before anything is
    sent), not in the vault. With 1 XLM or more the refusal is the vault's own 15, on-chain.
  - The step times in `STAGE_MS` are measurements of 2026-12-22. If testnet gets slower, the card says so by itself; the numbers then only
    make the first estimate too short.
  - A fresh reviewer read the code, the texts and the screens: 12 findings, all checked; fixed (or, for wording, corrected) in the commit they belong to. The ones that
    matter outside this flow: `Chain.submit` treats `TRY_AGAIN_LATER` as not sent (it used to wait 60 s and call it unconfirmed);
    `humanError` has its own text for a fee surge and for an unconfirmed step; the panel no longer shows a made-up window for a vault that came
    with its rule (backup or landing page); a retry of the setup looks for a rule on the chain first, so the agent never gets two budgets.
  - Still true: an incomplete secret key typed after other text in the address field is not recognised. It stays in the field, unsaved and unsent.
  - Checked in a browser on testnet: setup 27 to 28 s; 15 for an address without an account, 3221 above the budget, a payment within it, several
    tries on one vault, faked faucet limit and lost network, keyboard only, 390 px, and the whole panel flow. Page load: reads only.

- **Independent review and last check** (2026-12-22): **done**, two rounds, `docs/REVIEW.md` last section. No Critical or High, one Medium (R-01, a
  lost rule in the panel), no contract change. Fixes `b4ba229` to `72ad94b`. Clean clone with only the README: every step worked.
  - Final suite: cargo 5+14+12+2+7+27+25 and 11+1, clippy, both typechecks, vitest 90, digest 12, client 15, mcp 24, x402 11, review PoCs 15, `config:check`,
    app:build, `proof:verify` 26/8/11/12/16/17/16, npm audit 0 (root and video), TTL dry run 89.5 days. CI green on `04baad5`, production Ready.
  - Live site: robbery refused with 15 (`3a97ee59...`), then in the panel revoke, new rule, A paid, C refused with 15, revoke.
  - `showcase:pay`: 1 XLM to A, `d53ce22b...`, fee 0.0106 XLM, budget 49 / 50.
  - The review's two temporary clones were deleted on 2026-12-23 with the owner's approval.

- **Demo video v2** (2026-12-23): **done, on the site** (`2214a7d`): https://youtu.be/Pty7i3OD2rg, 2:25. `docs/VIDEO.md`, section "Versions". `video/out/halyard-demo-v2.mp4` (2:25) and its
  contact sheet exist on the owner's machine only, next to v1, which stays.
  - New opening scene `s0`: a real robbery of a new vault on the live site (`video/capture/rob.mjs`, `video/src/rob-run.json`, vault `CA3G5SXI…NCX7V32M`,
    refused transaction `4884f6cb...`, error 15). Scene 3 shows the new landing page. The other scenes and their voice are those of v1.
  - `video/scripts/check-numbers.mjs` now also checks the robbery: six hashes, both transfers, the error code, the vault's balance today.
  - `VIDEO_ID` and the lengths in `app/src/routes/Landing.tsx`, the link in `README.md` and `docs/VIDEO.md` point to v2. Checked on the live site:
    the player loads and plays v2, no console errors. A new video changes the same places (the length is also written out in words there).

- **README visuals** (2026-12-23, PR https://github.com/devorun/halyard/pull/4, merged to `main` as `c4209bc`, merge commit, no squash): **done**.
  - `docs/images/`: cover, three link buttons, GIF of the robbery (8.4 s, 1.8 MB, from the frames in `video/public/rec/rob`), three screenshots.
    The panel and robbery pictures are crops of the video recordings (runs of 2026-12-21 and 2026-12-23), the `/proof` one is from the live site. The
    scripts that made them are not in the repository.
  - README order: cover, warning, one sentence, links, GIF, problem and answer, diagram (Mermaid), quickstart, testnet records, screenshots, MCP,
    difference, seven limits, docs. The other limits are in `docs/LIMITS.md`, which also gained: own review is no audit, stolen and lost owner key, testnet
    resets, `mcp:setup` rules without expiry.
  - Site: the limits link on the landing page is now "Full list of limits" and opens `docs/LIMITS.md` on `main` (`d4c9ac9`). Nothing else changed there.
  - GitHub page: description, website and eight topics are set.
  - Checked: 152 tests, CI green on the PR and on `main`, production deploy, the link on the live site (no console errors), all README images and the
    diagram on the repository's home page; desktop and phone width, light and dark. A video with a new length also changes `docs/images/button-video.png`.

## Next steps

1. **Rent price: closed, no decision open** (2026-12-23). It was an event of 2026-12-22: the state passed the 7.0 GB target and a rule's first payment
   went up to 192 XLM. The network's target is now 11.0 GB; on 2026-12-23 00:40 UTC the average state was 7.334 GB and a first payment cost 0.047 XLM
   (`f07cf653...`), read from the chain, numbers in SPIKE 13.5. The owner decided: no fee-bump, no client change. It can happen again if the
   state passes the new target: look at both numbers before the deadline (`configSettingContractLedgerCostV0` and
   `configSettingLiveSorobanStateSizeWindow` through `getLedgerEntries`).
2. The other steps are done (see "Independent review" above). Before the deadline: look at the site once, `proof:verify`, `showcase:pay`.
- Ideas not done: a record of a real model running into a chain refusal; rule expiry in `mcp:setup`; an owner key file outside the repository.

- Feature cutoff: 26 December evening. P1 part 2 (max-payment, USDC) is done; the panel stays XLM only by decision.

- Before the deadline: `npm run ttl:extend -- --dry-run`; entries live until about 2027-03-22 after the 2026-12-22 runs.

- Watch for answers to our comment on x402-foundation/x402#3764, posted 2026-12-21 with the owner's approval:
  https://github.com/x402-foundation/x402/issues/3764#issuecomment-7909129991 (text: `docs/x402-issue-comment.md`).
  That repository asks for disclosure of significant AI use in pull requests (CONTRIBUTING.md), if one is ever opened.
- After a new `@x402/stellar` release: `npm run x402:probe`, and drop the patch if the event check is fixed upstream.
  The loader refuses any version other than 2.34.0.

- Before the deadline: the window rolls, so 24 h after the last payment the live budget
  is back to 50 / 50 and the countdown shows "Full". Run `npm run showcase:pay` (or two) shortly before it.

- Test every CSP change on a Vercel preview deploy (open a PR) before merging to `main`.
- Post-deploy checks from `docs/WEB_PLAN.md` (KONTROL): private window and mobile, console, every `/proof`
  link, Network tab.
- `cargo audit`: `crypto-bigint` 0.5.5 and `curve25519-dalek` 4.1.3 (host / tests only) and `heapless` 0.8.0
  warnings (in the wasm via `stellar-strkey`) are pinned by soroban-sdk 28 / stellar-accounts 0.8.0; revisit when
  OpenZeppelin moves to a newer SDK. Review regression tests: `node --test packages/client/test/review_poc.test.ts`.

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
(cd contracts && cargo test)                    # 5 + 14 + 12 + 2 + 7 + 27 + 25
(cd contracts/mldsa-verifier && cargo test)     # 11 + 1
npm run demo / proof:verify / proof:readme      # demo rewrites latest.json; then config:gen + proof:readme
npm run demo -- --regression                    # writes only docs/proof/regression-<run id>.json
npm run showcase:setup                          # only once; a vault already exists (needs --force for a new one)
npm run demo:max-payment                        # new vault, cap 10 XLM: 2 ✅ + 2 ❌ on-chain, writes docs/proof/max-payment-<date>.json
npm run demo:usdc               # USDC demo; buys its USDC on the testnet DEX, writes docs/proof/usdc-<date>.json
npm run mcp:setup / mcp:revoke                  # vault for an MCP client, keys in .secrets/mcp/<run id>/; both ask for the owner password
npm run mcp:proof                               # new vault, fixed MCP calls, writes docs/proof/mcp-<date>.json (never overwrites)
npm run test:mcp                                # MCP server (14) and owner key file (8) tests, offline
npm run x402:demo                               # local patched facilitator, 3 scenarios, writes docs/proof/x402-<date>.json
npm run test:x402                               # the patch's unit tests (11)
npm run x402:probe                              # do x402 facilitators accept an agent payment? (-- --settle: 0.1 XLM)
npm run showcase:pay                            # 1 XLM to A; -- --to B --amount 2 (at most 5 XLM, A or B only)
npm run ttl:extend -- --dry-run                 # TTL of shared contracts, account wasm, showcase vault (no --dry-run: extends, testnet)
npm run proof:verify                            # latest.json + newest showcase- (rule active), x402- and max-payment-<date>.json
npx -y vercel@69.2.0 ls halyard-stellar         # production deploy status after a push
npm run proof:verify -- docs/proof/panel-e2e-2026-12-15.json
```

## Removing the video tools

Everything installed for the demo video is in two places; nothing was installed system-wide. In WSL:

```sh
rm -rf ~/halyard-video-tools            # Python environments, voice models, raw takes (about 6 GB)
rm -rf ~/halyard/video/node_modules     # Remotion, Playwright and their packages (about 0.3 GB; npm install brings them back)
uv cache prune && npm cache verify      # optional: unused download caches
```

Not installed for this work, so leave them: ffmpeg, Chromium in `~/.cache/ms-playwright`, and the Kokoro / Whisper
environment and models, which belong to another project. WSL's virtual disk does not shrink by itself: the freed space is
reused inside WSL, and `wsl --shutdown` plus compacting the disk gives it back to Windows.

## Open issues

- **Rent price.** Normal again since 2026-12-23 (target 11.0 GB, see Next steps 1), but it can jump again. Before the deadline go through the panel
  once. The entries live until about 2027-03-22, so `ttl:extend` is not needed. Panel vaults from before `fa0aac7` have only 30 XLM on the agent's fee payer.
- **Unencrypted owner keys from before `ad231f0`: deleted.** The five folders in `.secrets/mcp/` (`2026-12-22T06-07-42Z`, `06-19-26Z`,
  `06-21-22Z`, `06-21-26Z`, `06-34-43Z`) were removed on 2026-12-22 with the owner's approval. No agent rule was left on those vaults, and
  nobody can change them any more. The keys of `06-34-43Z` had been printed once in a local session output: never use that vault again. The
  demo scripts' own throwaway keys (`.secrets/demo`, `usdc`, `x402`, `max-payment`, `showcase`) are plain files.
- WSL lost its default route once in this session (`fetch failed` everywhere while Windows was online): `wsl.exe --shutdown` fixed it.
- Review finding MP-03 (display only, needs a changed `VITE_MAX_PAYMENT_POLICY`) is open and harmless; `docs/REVIEW.md`.
- Vercel preview URLs are behind Vercel Authentication (302 to vercel.com/sso): the owner opens them while logged
  in. Changing that setting is the owner's call.
- /proof Showcase tab: later payments come from Horizon's payments of A and B (newest 200 each). If testnet Horizon
  prunes old history or is down, those rows are missing and the tab says so; the 8 setup rows always show. The tab's
  count shows the recorded 8 when another tab is open (the live read runs only on the Showcase tab).
- Live status now reads the showcase vault (day 5.5 D). The RPC's `getEvents` scans about 10,000 ledgers per call
  and keeps about a week: the landing scans at most 8 pages (about 4.6 days); older payments come from the setup
  record, checked on Horizon. If the showcase rule or the shared contracts disappear (testnet reset, TTL), the
  budget card says "Rule not found" and `proof:verify` fails on the showcase check.
- The showcase vault, like every panel vault, depends on the shared reference contracts' TTL: `npm run ttl:extend`.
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
- The panel's "old account" is its own temporary fee payer by default; a wallet is optional. Tested with the real Varial extension on 2026-12-21
  (migration + rejected signature); its Blockaid scan may warn about the site (reported as a false positive). `@stellar/freighter-api` 6.0.0 (used by the kit) is deprecated in favour of
  `@stellar/varial-sdk` and drops the kit's `address` option, so Varial signs with its active account; the panel
  refuses a signature from any other account than the connected one.
- `app/.gitkeep` is still there (harmless; removal was left to the owner).
- Day-3 issues still apply: hand-built resources in `submitForced`, policy order decides 3221 vs 15 for the
  stolen-key transfer, mocked ML-DSA in Rust tests, two Cargo workspaces.
