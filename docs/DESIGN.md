# Halyard design system

Day 5. One system for the landing page (`/`), the proof page (`/proof`) and the panel (`/app`). Dark, quiet,
precise: a security product that shows real testnet data, not a template. Every number and hash on the site
comes from `docs/proof/*.json`, `docs/SPIKE.md` or a live testnet read.

Source of truth in code: `app/src/styles/tokens.css` (tokens), `app/src/styles/base.css` (reset, type,
components), `app/src/styles/site.css` (landing and proof sections), `app/src/panel/panel.css` (panel only, ships
in the `/app` chunk). The brand symbol lives in one file, `app/src/brand/symbol.ts`; the header, the favicons, the
apple-touch icon and the Open Graph image are generated from it (`npm run brand:gen`).

## 1. Colour tokens

| Token | Value | Use | Contrast on `--bg` |
|---|---|---|---|
| `--bg` | `#0A0B0D` | page background | — |
| `--surface` | `#111317` | cards, table, header on scroll | — |
| `--surface-2` | `#16191E` | inputs, hover rows, code blocks | — |
| `--border` | `rgba(255,255,255,0.08)` | 1 px card and divider lines | — |
| `--border-strong` | `rgba(255,255,255,0.14)` | hover borders, inputs | — |
| `--text` | `#F5F7F8` | primary text, H2 first sentence | 18.4 : 1 |
| `--text-2` | `#9AA1AB` (5.5: was `#8A9099`) | secondary text, H2 second sentence, labels | 7.6 : 1 (7.1 : 1 on `--surface`, 6.8 : 1 on `--surface-2`) |
| `--text-soft` | `#B4BAC2` | body text of the problem cards (16 px) | 10.1 : 1 (9.5 : 1 on `--surface`) |
| `--accent` | `#2DD4BF` | the one brand colour: links, focus ring, highlight word, symbol | 10.5 : 1 |
| `--accent-hover` | `#5EEAD4` | hover tone of accent | 13.6 : 1 |
| `--accent-ink` | `#04201C` | text on accent fills | 9.9 : 1 on `--accent` |
| `--accent-soft` | `rgba(45,212,191,0.10)` | accent tints (badges, selected tab) | — |
| `--ok` | `#34D399` (emerald) | ✅ meaning only | 10.2 : 1 |
| `--bad` | `#FB7185` (rose) | ❌ meaning only | 7.3 : 1 |
| `--warn` | `#FBBF24` | the "keys live in memory" warning only | 11.5 : 1 |

Rules: one accent. Emerald and rose appear only next to an on-chain result (✅ / ❌) or an error, never as
decoration. No gradients except the hero's radial fade (accent at ≤ 8 % opacity). Light pill buttons on the dark
background (`--text` fill, `--bg` text) are the primary call to action; the accent is not used as a large fill.

## 2. Typography

- **Inter Variable** (self-hosted, `@fontsource-variable/inter`, OFL) for body and headings.
- **JetBrains Mono** 400 (self-hosted, OFL) for hashes, addresses, contract IDs, numbers in tables, code.
- `font-feature-settings: "cv11", "ss01"` off; tabular numbers (`font-variant-numeric: tabular-nums`) in tables
  and the number band.

| Role | Size | Weight | Line height | Tracking |
|---|---|---|---|---|
| H1 | `clamp(40px, 6vw, 72px)` | 600 | 1.04 | -0.02em (-0.03em above 64 px) |
| H2 (two-tone) | `clamp(28px, 3.5vw, 44px)` | 600 | 1.12 | -0.02em |
| H3 | 18 px | 600 | 1.35 | -0.01em |
| Body large (hero sub) | 18–20 px | 400 | 1.55 | 0 |
| Body | 15 px (problem cards: 16 px in `--text-soft`) | 400 | 1.6 | 0 |
| Small | 13 px | 400 | 1.5 | 0 |
| Eyebrow / section label | 12 px mono | 500 | 1.4 | 0.14em, uppercase |
| Big number | `clamp(40px, 5vw, 64px)` | 600 | 1 | -0.03em |
| Mono data | 13 px | 400 | 1.5 | 0 |

**Two-tone H2:** `<h2>Limits live on-chain. <span class="tone">The agent cannot change them.</span></h2>`: the
first sentence in `--text`, the second in `--text-2`.

## 3. Spacing, layout, radius

- Spacing scale (px): 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 120, 160 (`--s-1` … `--s-14`).
- Container: `max-width: 1200px`, side padding 24 px (16 px under 480 px).
- Section rhythm (5.5): two neighbouring sections are `--section` apart: 112 px desktop, 96 px at ≤ 1024 px, 72 px at
  ≤ 640 px; each section pads half of it on each side, so no section ends in an empty screen.
- Grid: 12 columns conceptually; in practice CSS grid with `gap: 16px` (cards) or `24px` (sections).
- Radius: `--r-sm 8px` (inputs, small buttons, tags), `--r-md 12px` (cards), `--r-lg 16px` (hero product
  card, large panels), `--r-pill 999px` (pill buttons, badges).
- Cards: `--surface`, 1 px `--border`, `--r-md`, padding 24 px (20 px mobile). No shadows except the hero
  product card (`0 30px 80px -40px rgba(0,0,0,.8)`).

## 4. Motion

- Transitions: 150 ms (colour, border), 200 ms (background), 250 ms (transform). Easing `cubic-bezier(.2,.7,.2,1)`.
- Reveal on scroll: `.reveal` starts at `opacity 0; translateY(12px)` and becomes visible in 500 ms ease-out when
  an IntersectionObserver sees it (threshold 0.15, once). No scroll-jacking, no parallax.
- Transaction feed (5.5; since 2026-12-22 in its own section "Recorded run" after How it works, not in the hero): "Replay of a real testnet run" + run date. The cards follow the run's story: A 20 ✅ →
  B 25 ✅ → A 10 more ❌ (limit) → C 5 ❌ (allowlist) → stolen key ❌ ❌ → owner revokes ✅ → payment after revoke ❌,
  then the replay starts again (the grant and the muxed checks are on `/proof`). One new card every 2.4 s (the last
  one stays 4.8 s); it grows in at the top in 450 ms, at most 3 cards are fully visible and the oldest fades out
  under a bottom mask. The box is full from the first frame (5.5): it opens on the first three steps (A 20 ✅, B 25 ✅,
  A 10 more ❌, no shake on load), and when the replay starts again the previous replay's last cards stay below the
  new card at 55 % opacity until they slide out, so the box never stands half empty. A budget bar above the cards starts at the rule's limit (50 XLM) and follows the accepted
  payments (30 → 5); every ❌ gives it a 420 ms red shake; after the revoke it shows "Revoked". All values come from
  `docs/proof/latest.json` at build time. It pauses on hover and focus, and when the tab is hidden.
- Vault door: bolts slide in 450 ms as setup stages finish; the wheel turns slowly while building, rattles while the payment is
  sent, and the door gives one 420 ms shake on a refusal. None of it under reduced motion.
- `prefers-reduced-motion: reduce`: no reveal (content visible), no feed animation (static summary: the final
  budget bar and every story step as one line), no smooth scroll, spinner stays.
- No animation library.

## 5. Components

| Component | Where | Notes |
|---|---|---|
| `Header` | all routes | wordmark + symbol, nav (Overview, Panel, Proof, GitHub), TESTNET badge; sticky, blurred `--bg` at 80 % after 8 px scroll |
| `Footer` | all routes | GitHub, MIT, "Built for Stellar Hacks: Full Orbit", attributions |
| `Symbol` / `Wordmark` | header, footer | SVG from `brand/symbol.ts`; wordmark is live Inter text, not an image |
| `Button` | everywhere | `primary` (light pill), `secondary` (outline pill), `ghost`, `danger`; sizes `md`, `sm`; same classes as panel buttons |
| `Badge` | hero, header, tables | `testnet` (accent, dot), `ok`, `bad`, neutral |
| `Eyebrow` | each section | mono uppercase label above H2 |
| `SectionHead` | each section | eyebrow + two-tone H2 + optional lede |
| `Card` | everywhere | surface card; `.card-hover` lifts border on hover |
| `FeatureCard` | problem section | lucide icon in a 36 px tinted square, title, text, optional source link |
| `VaultDoor` | hero, rob flow | SVG safe door with six bolts (one per setup stage) and the symbol on the hub; states idle, building, ready, attacking, blocked, paid, stopped; always next to the same state in words |
| `TxCard` | recorded run, live status | ✅/❌ mark, action, amount, short recipient, reason code, mono hash → stellar.expert |
| `Hash` | proof, technical, panel | mono, shortened `abcd1234…wxyz`, full value in `title` and copy button |
| `CopyButton` | hashes, contract IDs | `navigator.clipboard`, "Copied" state for 1.5 s, `aria-live` |
| `Stat` | number band | big number + mono label + source link |
| `Skeleton` | live status | shimmering block (static under reduced motion) |
| `Tabs` | proof | roving tabindex, arrow keys, `role="tablist"` |
| `Segmented` | proof filter | All / ✅ only / ❌ only (`aria-pressed`) |
| `DataTable` → cards | proof | table ≥ 768 px; each row becomes a card below |
| `Field`, `FileField` | panel | label + input; `FileField` hides the native input behind a "Choose backup file" button and shows the file name |
| `Banner` | panel | warn / bad / info |
| `StepList`, `Result` | panel | unchanged behaviour, restyled |

Focus: every interactive element gets `outline: 2px solid var(--accent); outline-offset: 2px` on
`:focus-visible`. Skip link "Skip to content" first in the tab order.

## 6. Sections of `/` (ASCII sketches)

```
1 HERO         (one main button; everything technical is further down the page)
┌──────────────────────────────────────────────────────────────────────┐
│ [◢ Halyard]   Overview  Panel  Proof  GitHub            ● TESTNET    │
│ Give your AI                                  ┌───────────────┐      │
│ agent a budget,                               │  vault door   │      │
│ not your keys.                                │ (VaultDoor)   │      │
│ sub: two plain sentences                      └───────────────┘      │
│ ( Try to rob this vault )  what happens       Inside: 1,000 test XLM │
│ Open the panel → · On-chain proof → · Video   Rule: 2 addresses, 50  │
│ Testnet only. Not audited. Not for real funds You hold: agent's key  │
└──────────────────────────────────────────────────────────────────────┘
   After the click the right side becomes the flow of section 6a.
2 TRUST LINE   Protocol 30 · OpenZeppelin smart accounts · ML-DSA-65 (FIPS 204)

3 PROBLEM      EYEBROW  /  two-tone H2
┌───────────────┐ ┌───────────────┐ ┌───────────────┐
│ [key]  title  │ │ [clock] NIST  │ │ [flame] stolen│
│ text          │ │ IR 8547 ↗     │ │ key text      │
└───────────────┘ └───────────────┘ └───────────────┘

4 HOW IT WORKS (desktop: sticky diagram left, steps scroll right)
┌──────────────────────────┐   01 Vault        ← active step: text --text,
│   [sticky SVG diagram]   │   02 Limited right   others --text-2;
│  owner ─▶ vault ─▶ agent │   03 Revoke with one signature
│  highlights current step │   (mobile: diagram on top, steps stacked)
└──────────────────────────┘
   Diagram (5.5): rounded nodes (owner key, vault, agent rule with two policy chips, agent key), each with a lucide
   icon (KeyRound, Vault, ListChecks, Bot) in a tinted circle; thin 1.25 px connectors. The active step's nodes glow
   teal (accent stroke + drop-shadow); its connectors fill with accent in 700 ms, then carry a slow moving dash.
   Step 03 dims the rule and the agent and shows a "rule removed" badge (Ban icon, --bad). Reduced motion: the same
   states with no fill or flow animation.

5 NUMBERS     ┌────────┬────────┬────────┬────────┐
              │  19    │   7    │ 3,309  │ 1.2 %  │
              │ STEPS  │ ATTACKS│ BYTES  │ CPU    │  each → source
              └────────┴────────┴────────┴────────┘

6 LIVE STATUS  (5.5: the showcase vault, config/testnet.json `showcase`; its agent rule is never revoked)
               ┌ showcase vault ┐┌ agent budget left ┐┌ window resets in ┐
               │ balance (SAC)  ││ budget bar 30/50  ││ ≈ 23 h 41 min    │
               └────────────────┘└───────────────────┘└──────────────────┘
               ┌ last agent payments: RPC transfer events + recorded setup payments on Horizon ┐
               error → "Testnet data cannot be reached" + link to /proof
               Reads: getLedgerEntries (SAC Balance; OZ spending limit AccountContext(vault, rule)),
               getHealth + getEvents (paged, ~10,000 ledgers per call), Horizon /transactions.

7 TRY IT BAND  ┌──────── Create a vault in 20 seconds. ( Open the panel ) ────────┐

8 TECHNICAL    two columns: stack list (CAP-87 …) | contract IDs (mono, copy, ↗)

9 HONESTY      full-width note: H2 + six short items in two columns (bold title + one sentence) + README link

10 FOOTER      symbol · GitHub · MIT · Built for Stellar Hacks: Full Orbit · attributions
```

Recorded run (after How it works): section head on the left, the transaction feed on the right (stacked at ≤ 960 px).

Demo video (final polish, after the recorded run, `id="video"`, linked from the hero): eyebrow + two-tone
H2 + lede (real testnet run with shortened waits, local patched facilitator, AI voice-over), then a 16:9 poster (grid
background, teal play button, chapter line). Nothing is requested from YouTube until the click; then the poster becomes
a `youtube-nocookie.com` iframe (`referrerpolicy="strict-origin-when-cross-origin"`, because the site sends no referrer
and the player needs the origin). CSP: `frame-src https://www.youtube-nocookie.com` only. "Or watch it on YouTube" link
below.

## 6a. The robbery flow on `/`

Starts only when the main button is pressed; before that the page makes no key, no faucet call and no transaction. Code:
`app/src/lib/rob-session.ts` (steps, no React), `app/src/lib/rob-input.ts` (form checks), `app/src/rob/` (the lazy chunk
with the UI), `app/src/site/RobStage.tsx` (the frame on the landing page).

| State | What the visitor sees |
|---|---|
| building | Six steps with ticks, "about N seconds left", and the form, which can be filled in already |
| ready | The form: address (or "Generate a random address for me") and amount, at least 1 XLM |
| attacking | The amount and address, signed with the agent key and sent |
| result | Refused / paid / another reason, the balance read before and after, the transaction link, try again, open in the panel |
| failed | What went wrong in plain words, "Try again" (goes on from the step that failed, or from the start if there is no vault yet) and a recorded theft from `docs/proof/`, with its date and the label "Recorded run, not yours" |

Typical step times, measured on testnet on 2026-12-22: faucet 3.0 s, vault 5.2 s, deposit 5.1 s, demo accounts 5.0 s, rule
5 to 8.5 s; 27 s for the whole setup in the browser. A step that takes longer than expected says so instead of
counting on. The refused payment takes about 10 s.

The amount is between 1 XLM and what the vault holds. Asking for more than it holds fails in the token, before the vault's rules. The
minimum is 1 XLM because a smaller payment to an address that does not exist yet is refused by the token (it cannot open the
account), not by the vault. Keys live in the tab's memory only; the panel gets the same vault through memory, not storage.

## 7. `/proof`

```
EYEBROW ON-CHAIN PROOF / two-tone H2
[ Reference run | Regression run | Panel e2e | Showcase vault ]   (tabs)
┌ run info: run ID · date · network · result 26/26 · contracts (mono, copy, ↗) ┐
[ All | ✅ only | ❌ only ]                                  (filter)
┌──┬───────────────┬──────┬──────┬──────────────────┬──────────────┬────────┬──────┐
│ #│ step          │ exp. │ act. │ reason / code    │ tx hash  ⧉ ↗ │ ledger │ time │
└──┴───────────────┴──────┴──────┴──────────────────┴──────────────┴────────┴──────┘
mobile: one card per row: "#19 ❌ expected ❌" / step / reason / hash / ledger · time
```

Data is imported at build time from `docs/proof/latest.json`, `regression-*.json` and `panel-e2e-*.json`
(JSON only, no SDK). The panel e2e record has no per-step "actual" field; the page shows its expected result and
error code and says so (checked with `npm run proof:verify`).

Showcase vault tab (5.5): the setup rows come from the newest `docs/proof/showcase-<date>.json`. Payments made later with
`npm run showcase:pay` are not in the record: the tab reads them live from Horizon (`lib/horizon-payments.ts`, plain
fetch: `/accounts/{A|B}/payments?join=transactions`, the native transfers from the vault) and lists them after the
setup rows, marked "read live from Horizon". Horizon keeps the history, unlike the RPC event store (about a week). If
Horizon cannot be reached, the tab says so and shows the recorded rows only. The fetch runs only while the tab is open.

## 8. `/app`

Same tokens and components; the flows, texts and behaviour stay as built on day 4. Cards, buttons, inputs, banners,
step lists and results take the new classes. The backup card shares its column with "Before you connect a wallet" (real Varial test on
2026-12-21, possible Blockaid warning reported as a false positive, test wallet only), so the column is as tall as the
migration card next to it. The restore form's file input is visually hidden and driven by a
"Choose backup file" button (a `<label>` bound to the input, keyboard reachable) that shows the chosen file name.

## 9. Weight budget

- The landing route ships React, React Router, the route code and inline SVG icons. No Stellar SDK, no ML-DSA,
  no `packages/client` import: live status uses plain `fetch` JSON-RPC (`getLatestLedger`, `simulateTransaction`
  is not needed) and Horizon REST.
- The panel CSS ships in the panel chunk.
