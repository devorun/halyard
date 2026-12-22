# Web panel

> Testnet only. Not audited. Not for real funds.

The panel at [/app](https://halyard-stellar.vercel.app/app): what it does, how it handles keys, wallets and hosting.

The panel runs the whole scenario in the browser, with no wallet needed: create a vault (ML-DSA-65 key and a
temporary Friendbot-funded fee payer, generated in the tab), migrate XLM into it, download an encrypted backup,
give a demo agent a limited rule, run the agent (✅ / ❌ on-chain, with the contract error in plain words) and
revoke it. Every action is a real testnet transaction with an explorer link.

```sh
npm install
npm run app:dev         # http://localhost:5173/app (Vite dev server)
npm run app:build       # static build in app/dist; /app is a separate lazy-loaded chunk
npm run preview -w app  # serves app/dist with the same security headers as vercel.json
npm run app:test        # Vitest: backup encryption, minutes / hours → ledgers, error codes, M/W refusal, wallet checks
npm run app:typecheck
```

## Migrate from your own wallet (optional, testnet)

By default the panel migrates XLM from its own temporary account. "Connect wallet" in the migration card moves
testnet XLM from a browser wallet instead, through [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit)
2.8.0 (MIT; loaded only after the click):

- Offered wallets: Varial (formerly Freighter), Fordefi, Klever and Bitget, as browser extensions only. No
  WalletConnect, popup or iframe wallet, and no change to the site's CSP.
- A wallet that is not on testnet, or does not say which network it is on, is refused: when it connects and again
  right before it signs.
- Before the wallet is asked, the panel shows the recipient (your vault), the amount and the highest fee, read back
  from the transaction itself. It refuses to continue unless the transaction is exactly one native XLM `transfer`
  from the wallet to the vault with that amount. A signed transaction that differs from the reviewed one, or is not
  signed by the connected account, is not sent.
- The wallet signs this one transaction and nothing else. Halyard never asks for a secret key or a recovery phrase,
  and owner and agent transactions are still paid by the temporary fee payer.

Tested with the real Varial extension on testnet (2026-12-21): a migration into a new vault, and a signature rejected
in the extension (nothing was sent). Varial's security scan (Blockaid) may show a warning for this new site; we
reported it to Blockaid as a false positive. The default flow, without a wallet, shows no such warning.

Manual test with a real extension (use a new wallet made for testing, never one that holds real funds):

1. Install Varial from https://varialwallet.com, create a **new** wallet and switch its network to **Testnet**.
2. Copy its G address and fund it: open `https://friendbot.stellar.org/?addr=<G address>`.
3. Open `/app`, click "Create vault" and wait for the vault. (Install the extension before this step: a page reload
   forgets the vault's keys.)
4. In "Migrate from my wallet (testnet)" click "Connect wallet", then "Connect Varial", and approve in the extension.
   The short address, the balance and the "Your wallet" comparison card appear.
5. Enter an amount and click "Review transfer". Check the vault address and the amount.
6. Click "Sign with Varial", compare the same values in the extension and approve. The panel shows the transaction
   link and the vault balance grows by the amount.
7. Negative checks: reject a signature in the extension (nothing is sent); disconnect, switch the wallet to the public
   network and connect again (the panel refuses it).

Configuration: the panel reads [config/testnet.json](../config/testnet.json) at build time (public: contract IDs,
the account wasm hash, RPC, Horizon and Friendbot URLs, the testnet passphrase), so a build needs no
environment variables. The file is generated from the [reference run](REFERENCE_RUN.md) by `npm run config:gen`;
`npm run config:check` fails if it is stale or if `connect-src` in `vercel.json` misses one of the URLs.
Optional build-time overrides (see `.env.example`): `VITE_RPC_URL`, `VITE_HORIZON_URL`, `VITE_FRIENDBOT_URL`,
`VITE_MLDSA_VERIFIER`, `VITE_ED25519_VERIFIER`, `VITE_SPENDING_LIMIT_POLICY`, `VITE_ALLOWLIST_POLICY`,
`VITE_ACCOUNT_WASM_HASH`. The shared verifiers and policies are reused, and each user's vault is a new
instance of the account wasm already on the ledger. If you change the RPC, Horizon or Friendbot URL, change
`connect-src` in `vercel.json` too.

How it handles keys: the ML-DSA-65 seed, the fee payer and the demo agent key exist only in the tab's memory;
nothing goes to localStorage, a server, a log or a URL. Reloading the page forgets them, and the panel says so.
The backup file is encrypted in the browser with WebCrypto (PBKDF2-SHA256, 600,000 iterations, AES-256-GCM,
header bound as additional data); there is no extra crypto package. The panel uses this repository's own
client (`packages/client`), not Smart Account Kit, because Smart Account Kit's compatibility with an ML-DSA
signer is not verified and it would add an unaudited dependency.

Hosting: a static build on Vercel's free plan (`vercel.json`: SPA rewrite, CSP limited to the testnet RPC,
Horizon and Friendbot, `frame-src` only `https://www.youtube-nocookie.com` for the demo video, `frame-ancestors 'none'`,
no analytics). The video player loads only after a click on the landing page. Any static host works.
