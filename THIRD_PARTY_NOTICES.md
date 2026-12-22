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

## x402 — Stellar verifier and core packages (local demo only)

- Source: https://github.com/x402-foundation/x402, npm packages `@x402/stellar` 2.34.0 and `@x402/core` 2.34.0, built
  from commit `6db240ae6b70fd8b5bc9eb02b9224c53a9d664da` (npm provenance attestation).
- License: Apache-2.0, "Copyright 2026 x402 Foundation". Their dependency `zod` 4.6.7 is MIT.
- Used as development dependencies by `scripts/x402/`, not vendored and not part of the site.
- **Changed by us:** `patches/x402-stellar-2.34.0-policy-events.patch` changes one check in the verifier file
  `dist/esm/exact/facilitator/index.mjs`. `scripts/x402/patched-verifier.ts` applies it to a temporary local copy at
  run time; the installed package, with its `LICENSE` and `NOTICE`, is not modified and no patched copy is distributed.
  The patch is our own code, follows the rule proposed in x402-foundation/x402#3764, and is not endorsed by the x402
  Foundation. The patched file stays under Apache-2.0.

## Web panel (`app/`) — npm packages

Bundled into the site:

| Package | License | Use |
|---|---|---|
| `react`, `react-dom` | MIT | UI |
| `react-router` | MIT | routes `/`, `/app`, `/proof` |
| `lucide-react` (Lucide icons) | ISC | icons |
| `@fontsource-variable/inter` (Inter Variable, The Inter Project Authors) | SIL OFL 1.1 (fonts), MIT (CSS) | UI font, self-hosted |
| `@fontsource/jetbrains-mono` (JetBrains Mono, The JetBrains Mono Project Authors) | SIL OFL 1.1 (fonts), MIT (CSS) | monospace font, self-hosted |
| `@stellar/stellar-sdk` | Apache-2.0 | transactions and RPC (shared with `packages/client`) |
| `@noble/post-quantum`, `@noble/hashes` | MIT | ML-DSA-65 and SHA-256 (shared with `packages/client`) |
| `@creit.tech/stellar-wallets-kit` 2.8.0 (Stellar Wallets Kit, Creit Technologies LLP) | MIT | four wallet extension modules for "Migrate from my wallet"; loaded only after "Connect wallet" |
| `@stellar/freighter-api` 6.0.0 (Stellar Development Foundation) | Apache-2.0 | used by the kit's Varial (formerly Freighter) module |
| `@preact/signals`, `@preact/signals-core`, `preact` | MIT | used by the kit's module code |
| `@std/encoding` (Deno standard library, vendored in the kit) | MIT | used by the kit's Varial module |

Stellar Wallets Kit: https://github.com/Creit-Tech/Stellar-Wallets-Kit, "MIT License, Copyright (c) 2023 Creit
Technologies LLP". Its other wallet SDKs (among them the GPL-3.0 `@lobstrco/signer-extension-api` and the `@reown/*` /
`@walletconnect/*` packages with their own license) are neither installed nor shipped: `overrides` in `package.json`
replace them with the empty `config/npm-stub/` (docs/SPIKE.md, section 12). `htm` (Apache-2.0) is installed with the
kit but not shipped. Wallet names are used only to name the wallets; no wallet logo is used.

Build and test only (not shipped): `vite` (MIT), `@vitejs/plugin-react` (MIT), `vitest` (MIT), `@types/react`,
`@types/react-dom` (MIT). The font files keep their OFL license text in `node_modules/@fontsource/*/LICENSE` and
`node_modules/@fontsource-variable/*/LICENSE`;
the fonts are used unmodified.

## Brand assets (`assets/brand/`, `app/public/`)

Logo concept generated with ChatGPT (OpenAI) on 2026-12-15 and redrawn as SVG for this project.

- `assets/brand/source/halyard-logo-concept.png`: the generated concept image, kept unchanged as the reference.
- `app/src/brand/symbol.ts`: the symbol redrawn by hand as three flat SVG paths. The favicon, the apple-touch
  icon, the Open Graph image and `assets/brand/halyard-symbol-*.svg` are generated from it (`npm run brand:gen`).
- The wordmark is live text set in Inter (SIL OFL 1.1, above), not an image. The Open Graph image renders Inter and
  JetBrains Mono (SIL OFL 1.1) into a PNG.
- Released with the project under the MIT license.

## Demo video (`video/`): tools

Used locally to make the video. Not vendored, not part of the site, the contracts or the root npm workspaces.
Details: [docs/VIDEO.md](docs/VIDEO.md).

| Tool | License |
|---|---|
| Remotion 4.0.550 (`remotion`, `@remotion/cli`, `@remotion/media`), Copyright © 2026 Remotion | Remotion License, Free License (individuals and organizations of up to 3 people): https://github.com/remotion-dev/remotion/blob/main/LICENSE.md. Not an open-source license; anyone who runs `video/` must be eligible themselves |
| `mediabunny`, `@mediabunny/*` (dependencies of Remotion) | MPL-2.0, unmodified |
| Playwright (`playwright-core`), Copyright (c) Microsoft Corporation | Apache-2.0 |
| React, `@fontsource-variable/inter`, `@fontsource/jetbrains-mono` | as in the web panel list above |
| ffmpeg | LGPL / GPL, run as a separate program |
| faster-whisper 1.2.1 (SYSTRAN) and the Whisper small.en weights (OpenAI) | MIT |

## Demo video: text-to-speech models (voice candidates)

Five synthetic voices were tried; **the video uses Qwen3-TTS, voice Aiden**. No model file or sample is in this repository. The video says "AI-generated
voice-over" whichever voice it uses.

| Model | License | Notice |
|---|---|---|
| Qwen3-TTS-12Hz-0.6B-CustomVoice (Alibaba Cloud, Qwen team), voices Aiden and Ryan | Apache-2.0 | https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice |
| Supertonic 3 (Supertone Inc.), voice M1 | model: OpenRAIL-M; code: MIT | https://huggingface.co/Supertone/supertonic-3. Its use restrictions (Attachment A) ask for a clear statement that the content is machine generated |
| Pocket TTS (Kyutai), voice "paul" | model: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); code: MIT | https://huggingface.co/kyutai/pocket-tts-without-voice-cloning, unmodified. The voice is derived by Kyutai from speaker p259 of the CSTR VCTK Corpus (J. Yamagishi, C. Veaux, K. MacDonald; University of Edinburgh, CSTR), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), https://datashare.ed.ac.uk/handle/10283/3443 |
| Kokoro-82M (hexgrad), voice bm_fable | Apache-2.0 | https://huggingface.co/hexgrad/Kokoro-82M |

Music: our own, synthesised by `video/audio/music.py` without samples or third-party material (MIT, as this repository).
The video briefly shows the public transaction page of stellar.expert (StellarExpert), as the place where anyone can check a hash.

## MCP TypeScript SDK 2.6.0 and zod 4.6.7 (`packages/mcp`)

- `@modelcontextprotocol/server` (and its `@modelcontextprotocol/core`), source
  https://github.com/modelcontextprotocol/typescript-sdk. License: Apache-2.0; contributions not yet relicensed stay MIT
  (see the package's `LICENSE`). `@modelcontextprotocol/client` is used by the tests only.
- `zod`, source https://github.com/colinhacks/zod. License: MIT. Input checks of the MCP server.
- `@opentelemetry/api`, a dependency of the SDK. License: Apache-2.0.
- npm dependencies, unmodified, not vendored and not in the site's bundle.
