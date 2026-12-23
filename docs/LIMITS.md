# Limits: what is mocked or not done yet

> Testnet only. Not audited. Not for real funds.

The full list. The [README](../README.md#limits-what-is-mocked-or-not-done-yet) has the most important ones in short.

- **Not audited.** Testnet only. We reviewed it ourselves, with AI agents ([REVIEW.md](REVIEW.md)); that is not an audit.
- **A stolen owner key controls everything.** The owner rule matches every call and has no limits. In the panel, keys live in the browser
  tab's memory; a compromised browser can read them.
- **A lost owner key without a backup is a lost vault.** There is no recovery: without that key nobody can change the rules or move the rest
  of the money.
- **Testnet can be reset**, and contract entries on it expire (ours are extended until about 2027-03-22).
- **Testnet fees move.** On 2026-12-22 testnet's contract state outgrew the network's target of 7.0 GB and its rent price rose several
  hundred times: a rule's first payment cost 131, three hours later 192 test XLM instead of 0.4, a later one about 10 instead of 0.03. The
  target was then raised to 11.0 GB: on 2026-12-23 the state was 7.33 GB and a rule's first payment cost 0.047 XLM. **It can happen again**
  when the state passes the new target. The panel and the scripts leave room for prices like those of 2026-12-22, but a transaction can pay at most about
  429 XLM: above that, new vaults cannot be set up until the price falls, and the site says so. Vaults made in the panel before 2026-12-22 have
  little on the agent's fee payer. Numbers: [docs/SPIKE.md](SPIKE.md), section 13.5.
- **Web panel.** Nothing on-chain is mocked; every button sends a real testnet transaction. What is simplified:
  by default the "old account" that migrates into the vault is the panel's temporary Friendbot-funded fee payer
  (a wallet is optional, see "Wallet migration"); the demo agent is rule-based (no AI model) and runs in the same tab, with its own fee
  payer; recipients A, B, C and the "attacker" are fresh testnet accounts the panel creates. The demo script
  (`npm run demo`) still generates and stores its own keys in `.secrets/`.
- **AI agents.** The demo agent (panel and scripts) is rule-based. A real model can connect through the
  [MCP server](MCP.md). Halyard does not prevent prompt injection; it only bounds the damage: a fooled agent,
  or a stolen agent key, can pay listed recipients up to the budget of every window until the owner revokes the rule. Our
  [three trials](MCP.md#prompt-injection-trials) are too few to say how often models fall for it. `mcp:setup` stores the
  owner key encrypted with your password and the agent key as a plain file in `.secrets/`; a malicious program on that machine
  can still read the password while you type it.
- **Wallet migration.** Tested on testnet with the real Varial extension (2026-12-21: migration, and a rejected
  signature that sent nothing) and with a simulated extension (network, balance and amount refusals); Fordefi, Klever
  and Bitget are untested. Varial's security scan (Blockaid) may warn about the site; reported to Blockaid as a false
  positive. It moves native XLM
  only: other assets, trustlines and offers stay in the wallet, and so does the account's minimum reserve. The wallet's
  key is still Ed25519, so what stays behind is as quantum-vulnerable as before. "Disconnect" makes the panel forget
  the wallet; the extension may keep its own permission for the site until you remove it there.
- **x402 works only with our local, patched facilitator.** No official or hosted facilitator accepts an agent payment
  from a Halyard vault today. The x402 demo's facilitator and endpoints run on `127.0.0.1` for the length of the demo;
  its paid content is a small testnet status report. The site and the panel have no x402 feature.
- **How rejected transactions reach the chain.** Refused payments are normally never sent. The demos send them on purpose, so that the
  refusal is on-chain. A simulation of a call the account rejects returns no resource footprint, so `submitForced` in `packages/client/src/halyard.ts` builds it by hand: the footprint of
  the same call simulated in recording mode (token balances, the auth entry's nonce) united with the footprint
  of an allowed agent transfer simulated in enforcing mode (account rules, verifier, policy entries), with the
  resources of both added up plus 50%. The demo then checks that each such transaction failed with
  `invokeHostFunctionTrapped` and the expected contract error in the on-chain diagnostic events, not with a
  resource error.
- **Recipient B** is a contract: a second instance of the Halyard account (same code, its own throwaway
  ML-DSA key), deployed by the demo. `W` addresses only exist for contracts.
- **Owner signatures in the Rust account tests use a mock ML-DSA verifier.** The soroban-sdk 28 test host
  (needed by OpenZeppelin `stellar-accounts` 0.8.0) has no ML-DSA host functions. The mock accepts a
  signature only if it equals the auth digest it is asked to check, so the owner path still runs through
  `__check_auth`, but no ML-DSA cryptography runs in those tests. Real ML-DSA verification is covered by the
  verifier's own tests, the testnet spike and the testnet demo (owner adds and removes the agent rule).
- **Agent signatures in tests are real** Ed25519 signatures, checked by the real verifier contract. No test
  in `agent_scenarios.rs` uses `mock_all_auths`; only the issuer's `mint` in test setup is mocked.
- **Rust tests pay with a test Stellar Asset Contract for an issued asset**, not with native XLM. `npm run demo`
  uses the native XLM SAC. `contracts/account/tests/usdc.rs` runs the unchanged policies on the SAC of Circle's testnet
  USDC asset inside the test host; the balances there are local test values, not Circle's USDC. `npm run demo:usdc` uses
  the real testnet asset.
- **USDC is in the client, the scripts and the MCP server, not in the panel.** It is Circle's testnet asset without
  value. The panel works with XLM, which Friendbot gives every visitor; Circle's USDC faucet has a CAPTCHA. The demo script buys its USDC with test XLM on the testnet DEX instead; if
  nobody sells there, it stops with the faucet steps. A rule covers one token, so an agent that pays in XLM and in USDC
  needs two rules, each with its own limits. A `G` recipient needs a USDC trustline: the client checks this before
  signing, as a convenience; the token contract is what enforces it.
- **`W...` muxed contract recipients** cannot be built in soroban-sdk 28 tests; they are exercised on testnet by
  the demo (Protocol 30).
- **The allowlist is fixed at install time.** To change it, the owner removes the agent rule and adds a new one
  with the new list. The allowlist policy is what limits the recipients: an agent rule without it, even for a
  moment, lets the agent pay any address up to the spending limit.
- **Policy order.** When both policies reject a call, the error reported comes from whichever runs first
  (OpenZeppelin orders a rule's policies by address). The demo accepts either error for the stolen-key transfer
  to the attacker.
- **Removing policies.** If the owner removes both policies from the agent rule, OpenZeppelin falls back to
  plain signer matching for that rule, which then has no limits. Revoke an agent with `remove_context_rule`, not `remove_policy`.
- **The max-payment cap is per transfer.** It does not add up payments: the agent can split a payment into parts, each
  at or below the cap. The spending limit bounds the total per window, so the owner sets both. The cap is optional; a
  rule without it lets one payment use the whole remaining budget. It is fixed when the rule is created.
- **Spending history cap (OpenZeppelin spending limit).** The policy keeps at most 815 spends per window. A
  stolen agent key can fill it with many tiny payments to listed recipients and lock the agent rule for one
  window (error 3224): no funds can be stolen (the limit and the allowlist still hold), but the real agent
  cannot pay until old spends leave the window. The owner fixes it by removing the agent rule and adding a new
  one (with a new agent key if the old one was stolen).
- **Rule expiry is optional.** The panel's "Expires after (hours)" field sets OpenZeppelin's `valid_until`
  (hours → ledgers at 5 s per ledger, so the wall-clock time is approximate); blank means the rule lasts until
  it is revoked. The demo, the showcase vault and `mcp:setup` use rules without expiry.
- **Spending window** is set in ledgers (120 ≈ 10 minutes on testnet at 5 s per ledger), so it is exact in
  ledgers and approximate in wall-clock time. The demo stops if the window has moved on before a limit step.
- Two Cargo workspaces: soroban-sdk 28 contracts in `contracts/`, the ML-DSA verifier (soroban-sdk 30) on its
  own, until OpenZeppelin releases `stellar-accounts` on soroban-sdk 30.
