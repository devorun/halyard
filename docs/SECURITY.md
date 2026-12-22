# Security model

> Testnet only. Not audited. Not for real funds.

This section describes what the code does and points to the lines that do it. It is a description, not an audit (see
[Limits](LIMITS.md)). OZ = OpenZeppelin `stellar-accounts` 0.8.0; `storage.rs` links go to
[packages/accounts/src/smart_account/storage.rs](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs)
at tag `v0.8.0`. "Stellar docs" means
[Authorization](https://developers.stellar.org/docs/learn/fundamentals/contract-development/authorization) on
developers.stellar.org.

## Rules: who may sign what

- **Owner rule (id 0).** The constructor creates one `Default` context rule with a single
  `Signer::External(ML-DSA verifier, sha256(public key))` and no policies
  ([contracts/account/src/lib.rs:55-65](../contracts/account/src/lib.rs#L55-L65)). `Default` matches every context
  ([storage.rs:345-346](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L345-L346)),
  and a rule without policies needs all of its signers
  ([storage.rs:358-363](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L358-L363)).
  Adding or removing rules, signers and policies authorizes as the account itself, which only this rule matches
  ([contracts/account/src/lib.rs:12-16](../contracts/account/src/lib.rs#L12-L16)).
- **Agent rule.** `CallContract(token contract)` (the native XLM SAC unless another token is given, for example USDC), one `Signer::External(Ed25519 verifier, agent public key)`, and two or
  three policies: OZ's spending limit, Halyard's recipient allowlist and, if the owner sets a cap, Halyard's max-payment
  policy ([packages/client/src/halyard.ts:221](../packages/client/src/halyard.ts#L221),
  [:166-188](../packages/client/src/halyard.ts#L166-L188)). A `CallContract` rule applies only to calls to that contract
  ([storage.rs:329-350](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L329-L350)),
  and a rule past its `valid_until` ledger is refused
  ([storage.rs:320-325](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L320-L325)).

## How a signature is checked

1. The Soroban host calls the account's `__check_auth(signature_payload, signatures, auth_contexts)`. Halyard passes
   all three unchanged to OZ's `do_check_auth`
   ([contracts/account/src/lib.rs:73-80](../contracts/account/src/lib.rs#L73-L80)).
2. `do_check_auth` needs one rule id per context, validates each named rule against its context, and refuses any
   signer that is not in one of those rules (`UnauthorizedSigner`)
   ([storage.rs:635-671](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L635-L671)).
3. For each `External` signer it computes the **auth digest**
   `sha256(xdr(AuthDigestPreimage { account, signature_payload, context_rule_ids }))`, where `account` is the account's
   own address and `signature_payload` is the value the host passed in
   ([storage.rs:157-175](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L157-L175),
   [:659-663](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L659-L663)).
   It calls `verify(digest, key_data, sig_data)` on the signer's verifier contract; `false` fails with
   `ExternalVerificationFailed`
   ([storage.rs:396-407](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L396-L407)).
4. Then every policy of every selected rule runs `enforce`; a policy that panics fails the authorization
   ([storage.rs:676-686](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L676-L686)).

**Owner, ML-DSA-65.** The verifier (Starseal's, [contracts/mldsa-verifier/src/lib.rs:133-171](../contracts/mldsa-verifier/src/lib.rs#L133-L171))
requires a 32-byte digest, decodes `sig_data` as `{ public_key, signature }`, takes the parameter set from the key length
(1,952 bytes = ML-DSA-65), checks the signature length, returns `false` if `sha256(public_key)` is not the stored
`key_data`, and otherwise calls the Protocol 30 host function `ml_dsa_65_verify` with the FIPS 204 context string
`nido-mldsa-v1` ([:42](../contracts/mldsa-verifier/src/lib.rs#L42), [:157](../contracts/mldsa-verifier/src/lib.rs#L157)). A
signature that fails verification traps in the host. The client signs pure ML-DSA (not HashML-DSA) over the auth digest
with the same context ([packages/client/src/mldsa.ts:10](../packages/client/src/mldsa.ts#L10),
[:26](../packages/client/src/mldsa.ts#L26)), and before an owner signature it compares its own digest with the deployed
account's `auth_digest` view ([packages/client/src/halyard.ts:431-435](../packages/client/src/halyard.ts#L431-L435)).

**ML-DSA level.** The verifier accepts ML-DSA-44, 65 and 87 and reads the level from the public key's length
([:85-92](../contracts/mldsa-verifier/src/lib.rs#L85-L92)); Halyard's client creates and signs with 65 only
([packages/client/src/mldsa.ts:20-27](../packages/client/src/mldsa.ts#L20-L27)). The account stores `sha256(public key)`, so for a
stored signer both the key and its level are fixed: a weaker key has another hash and `verify` returns `false`
([:144-146](../contracts/mldsa-verifier/src/lib.rs#L144-L146)). Nobody can downgrade the owner key from outside. Two things this does
not cover: the owner can still add a weaker key as a new signer or rule, with a signature of the current key, and neither
the verifier nor the account can tell from a stored hash which level it stands for.

**Agent, Ed25519.** OpenZeppelin's example verifier on OZ's `verifiers::ed25519` module: `key_data` is the 32-byte public
key and `sig_data` a 64-byte signature over the same auth digest
([contracts/ed25519-verifier/src/lib.rs:26-28](../contracts/ed25519-verifier/src/lib.rs#L26-L28)). The agent key is not a
Stellar account; a separate G account pays its fees ([packages/client/src/signers.ts:24-30](../packages/client/src/signers.ts#L24-L30)).

## Credentials, nonce, expiry, network

- **Credential type.** The client signs only an address-credential entry (`sorobanCredentialsAddress` or
  `sorobanCredentialsAddressV2`) for the Halyard account, and only if the simulation returns exactly one auth entry
  ([packages/client/src/halyard.ts:416-422](../packages/client/src/halyard.ts#L416-L422)). The reference run's owner and
  agent transactions carry `sorobanCredentialsAddressV2` (decoded from the envelopes of `1af81c57…` and `2dd9dfad…` on
  Horizon).
- **Nonce.** The nonce comes from the recording simulation. The host verifies and consumes it, not Halyard's contracts:
  it stores each used nonce in a temporary entry and refuses the same nonce for that address until the entry expires
  (Stellar docs, "require_auth implementation details"). Halyard's contracts keep no nonces of their own.
- **Expiry.** The client sets `signatureExpirationLedger` to the latest ledger + 100 (about 8 minutes at 5 s per ledger)
  ([packages/client/src/halyard.ts:149](../packages/client/src/halyard.ts#L149), [:426](../packages/client/src/halyard.ts#L426)).
  The host refuses an expired entry, and one that expires later than the network's maximum TTL allows (Stellar docs,
  same section).
- **Network.** The client passes the configured network passphrase to the SDK's `authorizeEntry`
  ([packages/client/src/halyard.ts:439](../packages/client/src/halyard.ts#L439)), which hashes it into `networkId`. For V2
  credentials the preimage is `HashIdPreimageSorobanAuthorizationWithAddress { networkID, nonce,
  signatureExpirationLedger, invocation, address }`
  ([Stellar-transaction.x](https://github.com/stellar/stellar-xdr/blob/v30.0/Stellar-transaction.x)); the Stellar docs
  state that the payload includes the network ID, so an entry signed for testnet is refused on mainnet.
- **How this reaches the ML-DSA and Ed25519 signatures.** The host checks the auth entry; it does not look inside a
  custom account's signature. What binds the custom signatures is that they sign the OZ auth digest, and the digest
  contains the host's `signature_payload`, the hash of the preimage above
  ([storage.rs:661](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/accounts/src/smart_account/storage.rs#L661)).
  So each owner or agent signature is tied to one nonce, one expiry ledger, one network, one invocation tree, one
  account and one list of rule ids. Halyard adds no replay protection of its own. This follows from the code and the
  documentation; no Halyard test replays a signature on another network.

## What the signed call tree restricts

- The signed invocation is the whole call: contract, function name, every argument and any sub-invocations
  ([Stellar-transaction.x](https://github.com/stellar/stellar-xdr/blob/v30.0/Stellar-transaction.x),
  `SorobanAuthorizedInvocation`). The host requires each `require_auth` to match a path of the signed tree exactly
  (Stellar docs, "Matching Authorized Invocation Trees").
- On the agent rule, the allowlist policy also requires: a call to the configured token, function `transfer`, three
  arguments, `from` = the vault, a `to` that decodes as an `Address` (muxed `M` / `W` addresses do not, error 13), an
  amount above zero, and `to` on the list (error 15)
  ([contracts/allowlist-policy/src/lib.rs:162-206](../contracts/allowlist-policy/src/lib.rs#L162-L206)). The spending
  limit is OZ's rolling-window policy (error 3221 over the limit).
- **Optional cap per payment.** If the rule has the max-payment policy, every `transfer` must also satisfy
  `0 < amount <= cap` (error 111 above the cap). It repeats the checks on contract, function, arguments, sender and
  signers, so it also holds as a rule's only policy; it does not look at the recipient
  ([contracts/max-payment-policy/src/lib.rs:126-170](../contracts/max-payment-policy/src/lib.rs#L126-L170)). The owner sets
  the cap when creating the rule and changes it by replacing the rule. Review: [docs/REVIEW.md](REVIEW.md),
  "Max-payment policy and client changes".
- **M-01 fix (client).** The auth entry to sign comes from the RPC's recording simulation. Before any key signs, the
  client rebuilds the invocation from the operation it built itself (contract, function, every argument, no
  sub-invocations) and compares the two byte for byte; any difference throws `AuthEntryMismatchError` and nothing is
  signed ([packages/client/src/halyard.ts:423-424](../packages/client/src/halyard.ts#L423-L424),
  [:505-537](../packages/client/src/halyard.ts#L505-L537)). Tests:
  [packages/client/test/review_poc.test.ts:101-141](../packages/client/test/review_poc.test.ts#L101-L141); finding and fix:
  [docs/REVIEW.md](REVIEW.md) (M-01).

## What this does not protect against

- **A stolen owner key** controls the vault: the owner rule matches every call and has no policies. `mcp:setup` keeps it on disk
  encrypted with a password; a malicious program on that machine can still read the password while it is typed
  ([MCP.md](MCP.md#the-owner-key-and-its-password)).
- **Prompt injection.** Nothing here stops a model from following instructions hidden in what it reads. A fooled agent can
  pay listed recipients up to the spending limit; the vault bounds the damage, it does not prevent the attack.
- **A stolen agent key** can pay listed recipients up to the spending limit until the owner removes the rule, and can
  lock the rule for one window by filling the spending history (see [Limits](LIMITS.md)).
- **Split payments.** The optional max-payment cap applies to each transfer, not to the total: an agent can split a
  larger payment into several transfers below the cap. What limits the total is the spending limit per window.
- **Keys in the panel** live in the browser tab's memory; a compromised browser or page can read them.
- **Not audited.** The Rust account tests use a mock ML-DSA verifier (see [Limits](LIMITS.md)).
