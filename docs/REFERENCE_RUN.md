# Testnet reference run

> Testnet only. Not audited. Not for real funds.

The run behind the contract IDs in [config/testnet.json](../config/testnet.json). `npm run proof:readme` writes this page from the record; `npm run proof:verify` checks it against Horizon.

<!-- proof:start -->
Reference run `2026-12-14T23-14-26Z` (testnet, protocol 30): 26/26 transactions as expected.
Full record: [docs/proof/latest.json](proof/latest.json) (archive: [docs/proof/](proof/)).

| Contract | ID |
|---|---|
| ML-DSA verifier (Starseal) | [`CAM3WAGHLTZ7PGJA26VUN3BAXZ5CHFCLNMB65HZDB6CU7NJK6RDKLVHV`](https://stellar.expert/explorer/testnet/contract/CAM3WAGHLTZ7PGJA26VUN3BAXZ5CHFCLNMB65HZDB6CU7NJK6RDKLVHV) |
| Ed25519 verifier (OpenZeppelin example) | [`CAJ3M6BYG7BN5J2RRGRNYNOI72S4DGBX7FOJS7ELMSQXYQXVKNJAR4HL`](https://stellar.expert/explorer/testnet/contract/CAJ3M6BYG7BN5J2RRGRNYNOI72S4DGBX7FOJS7ELMSQXYQXVKNJAR4HL) |
| Spending limit policy (OpenZeppelin example) | [`CDE2GYP4ZM3DS2IYUTGB6Q4GEXSFRSOLC2SEJ6SDTU5BRVYMTCJETU5R`](https://stellar.expert/explorer/testnet/contract/CDE2GYP4ZM3DS2IYUTGB6Q4GEXSFRSOLC2SEJ6SDTU5BRVYMTCJETU5R) |
| Recipient allowlist policy (Halyard) | [`CCXBRDZTPWH6IFKRSPOEJFPLYNTGYLYNLK4BPJVMECHRBNCS4ZKVMPFX`](https://stellar.expert/explorer/testnet/contract/CCXBRDZTPWH6IFKRSPOEJFPLYNTGYLYNLK4BPJVMECHRBNCS4ZKVMPFX) |
| Halyard account (owner: ML-DSA-65) | [`CBAODCIN6TVQV3MY5QENLAIQ2MY5BB2BPCENHTNRBDMOWSQEDD6KZ4N4`](https://stellar.expert/explorer/testnet/contract/CBAODCIN6TVQV3MY5QENLAIQ2MY5BB2BPCENHTNRBDMOWSQEDD6KZ4N4) |
| Native XLM Stellar Asset Contract (network, not ours) | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| Recipient B (a second Halyard account) | [`CAMGJWE3NMKIVA2RNKVTVAIYT2NVDFIRBLENFTVJI6K2TKVPSPSOWAVY`](https://stellar.expert/explorer/testnet/contract/CAMGJWE3NMKIVA2RNKVTVAIYT2NVDFIRBLENFTVJI6K2TKVPSPSOWAVY) |

Agent rule id 1: 50 XLM per 120 ledgers, recipients A and B.

| # | Step | Expected | Result | Error code | Ledger | Tx |
|---|---|---|---|---|---|---|
| 1 | Friendbot funds the user's G account (owner fee payer) | ✅ | ✅ |  | 6253284 | [`553b6b140c…`](https://stellar.expert/explorer/testnet/tx/553b6b140c5ec97b879a4ad4533e088fb235d2693d408eaa02bf9e1286b6d0d1) |
| 2 | Friendbot funds the agent fee payer | ✅ | ✅ |  | 6253285 | [`617869174f…`](https://stellar.expert/explorer/testnet/tx/617869174feefc2d0c63d4bf54cbe4a188b983ab922c3b02f6cb1cafa6640c69) |
| 3 | User creates recipient A, recipient C and the attacker account | ✅ | ✅ |  | 6253286 | [`394abedcb9…`](https://stellar.expert/explorer/testnet/tx/394abedcb943cd47d74f58828abc8fa114ead5ff72e3fa599baea4d783fc7e07) |
| 4 | Upload mldsaVerifier wasm (2756 bytes) | ✅ | ✅ |  | 6253287 | [`9326835870…`](https://stellar.expert/explorer/testnet/tx/932683587004d5ac3114992938d681e1b9d91fc6bd32c534cd0b0647f75e5bb5) |
| 5 | Upload ed25519Verifier wasm (1388 bytes) | ✅ | ✅ |  | 6253288 | [`0ae6a43365…`](https://stellar.expert/explorer/testnet/tx/0ae6a433659b4156748c5cb9b5174dfd0d0979c5f0ff80331f356656d6e056a5) |
| 6 | Upload spendingLimitPolicy wasm (16151 bytes) | ✅ | ✅ |  | 6253289 | [`0bd838b30b…`](https://stellar.expert/explorer/testnet/tx/0bd838b30b009c7ebbf5ebd036ef9cdee939e2093d233e436c153c37c30f0d2c) |
| 7 | Upload allowlistPolicy wasm (14633 bytes) | ✅ | ✅ |  | 6253290 | [`eadd8cae5d…`](https://stellar.expert/explorer/testnet/tx/eadd8cae5dd4ec0163ef68e2ce6ae859403d04ec1ceca9e1b545ea642e9b5c7f) |
| 8 | Upload account wasm (45518 bytes) | ✅ | ✅ |  | 6253291 | [`b92ff56a95…`](https://stellar.expert/explorer/testnet/tx/b92ff56a95148a5e62803a943cf6993e6e0154e4cd40024713ba214e2ce667f2) |
| 9 | Deploy ML-DSA verifier | ✅ | ✅ |  | 6253292 | [`f0038efd83…`](https://stellar.expert/explorer/testnet/tx/f0038efd835a11db5faf7757d63715d85c5f26de42856b9d01792284cbf64d8f) |
| 10 | Deploy Ed25519 verifier | ✅ | ✅ |  | 6253293 | [`9351979764…`](https://stellar.expert/explorer/testnet/tx/935197976461687a1a9a6742c4db9c66c4fd1aa1b1f07db0f2d3ef1e2fedd450) |
| 11 | Deploy spending limit policy | ✅ | ✅ |  | 6253294 | [`048a456422…`](https://stellar.expert/explorer/testnet/tx/048a456422b3c5cd297769981b7e00b450503e14282ceb0bd68cf42e66719eb9) |
| 12 | Deploy allowlist policy | ✅ | ✅ |  | 6253295 | [`21d76faa4f…`](https://stellar.expert/explorer/testnet/tx/21d76faa4f23b1f17c385cd93841825e599295205e1d8d16541ee26277043fda) |
| 13 | Deploy Halyard account (owner: ML-DSA-65) | ✅ | ✅ |  | 6253296 | [`7374a86354…`](https://stellar.expert/explorer/testnet/tx/7374a86354050b9e24b3b72d7ea6857b8c207149337c3c0e867a9a858d94ac53) |
| 14 | Deploy recipient B (a second Halyard account, contract recipient) | ✅ | ✅ |  | 6253297 | [`4a2ad8da82…`](https://stellar.expert/explorer/testnet/tx/4a2ad8da824d10f8eb8c9e0736110974ba96678f8185ad64f0194fd095e2cb13) |
| 15 | Migration: user's G account → Halyard account, 1,000 XLM | ✅ | ✅ |  | 6253298 | [`9c89d56d54…`](https://stellar.expert/explorer/testnet/tx/9c89d56d549387a62481954cdc3dca44a1acba1ee2189fdf6f8d63e71d9e7246) |
| 16 | Owner adds the agent rule (50 XLM / 120 ledgers, recipients A and B), ML-DSA-65 signature | ✅ | ✅ |  | 6253299 | [`1af81c5776…`](https://stellar.expert/explorer/testnet/tx/1af81c5776fedd0e9f1bdbd83cb8f0acde9dee238bfbd0dcb4b02c00e1398cfb) |
| 17 | Agent pays A 20 XLM | ✅ | ✅ |  | 6253301 | [`2dd9dfadcd…`](https://stellar.expert/explorer/testnet/tx/2dd9dfadcd723b71af8f4b9eac2e4be2deb7775aa613b623d03f21c4d0cbb00d) |
| 18 | Agent pays B 25 XLM | ✅ | ✅ |  | 6253302 | [`97efac6d25…`](https://stellar.expert/explorer/testnet/tx/97efac6d2544e08a1ced9322841dccc062823a37d91e62de741de33e9cea02bd) |
| 19 | Agent pays A 10 XLM more (over the 50 XLM limit) | ❌ | ❌ | 3221 SpendingLimitExceeded (OZ spending limit) | 6253303 | [`e2d690c16c…`](https://stellar.expert/explorer/testnet/tx/e2d690c16cf97df1656b2de36e95431763a0c98e7cceee2442b128f01520e1e2) |
| 20 | Agent pays C 5 XLM (not on the allowlist) | ❌ | ❌ | 15 RecipientNotAllowed (Halyard allowlist) | 6253304 | [`9f680d24f6…`](https://stellar.expert/explorer/testnet/tx/9f680d24f6af3cffd70b2e77b9a892172c083c756c3c16a7de8059b0c5870640) |
| 21 | Agent pays A's muxed M address 1 XLM | ❌ | ❌ | 13 MuxedOrInvalidRecipient (Halyard allowlist) | 6253305 | [`20836b31bb…`](https://stellar.expert/explorer/testnet/tx/20836b31bb807651513a6c20d0dc09e85b79018f12168c966a172a6b77c12841) |
| 22 | Agent pays B's muxed W address 1 XLM (CAP-84, Protocol 30) | ❌ | ❌ | 13 MuxedOrInvalidRecipient (Halyard allowlist) | 6253306 | [`2472f88179…`](https://stellar.expert/explorer/testnet/tx/2472f88179c419962f375caab4be7cad0268af6a59e2de719e642cac1cb1fb0d) |
| 23 | Stolen key: whole balance (955 XLM) to A | ❌ | ❌ | 3221 SpendingLimitExceeded (OZ spending limit) | 6253308 | [`312e6bafdf…`](https://stellar.expert/explorer/testnet/tx/312e6bafdf9bbb5c7fb01740ae62b8c741ae4897a92fbd87bf12acd44b63d972) |
| 24 | Stolen key: whole balance (955 XLM) to the attacker | ❌ | ❌ | 15 RecipientNotAllowed (Halyard allowlist) | 6253309 | [`528ea4dd58…`](https://stellar.expert/explorer/testnet/tx/528ea4dd58016de1f6a0c24e1b0f53677e2500f825500533473d653444dce2fc) |
| 25 | Owner removes the agent rule, ML-DSA-65 signature | ✅ | ✅ |  | 6253310 | [`3a7be3be67…`](https://stellar.expert/explorer/testnet/tx/3a7be3be672d119c76b0e5fa67b8a6add0520d7b4d1f6045f16453ff30e129b6) |
| 26 | Agent pays A 1 XLM after revocation | ❌ | ❌ | 3000 ContextRuleNotFound (OZ account) | 6253311 | [`3751805124…`](https://stellar.expert/explorer/testnet/tx/37518051249f1dabe138980c6a32754b85e08bfa5f5a2bb768c1859a8d2c2c1d) |

Fees charged in this run (XLM, average per transaction):

| Transaction | Count | Average | Max |
|---|---|---|---|
| Owner adds the agent rule (ML-DSA-65) | 1 | 0.1618551 | 0.1618551 |
| Owner removes the agent rule (ML-DSA-65) | 1 | 0.0036103 | 0.0036103 |
| Agent transfer, accepted (Ed25519) | 2 | 0.096126 | 0.1489191 |
| Agent transfer, rejected on-chain | 7 | 0.0016836 | 0.0018125 |
| Migration transfer (G account → Halyard) | 1 | 0.0314456 | 0.0314456 |
| Wasm upload | 5 | 0.0040967 | 0.0112851 |
| Contract deploy | 6 | 0.0125928 | 0.0301771 |
<!-- proof:end -->
