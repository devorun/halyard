<!-- DRAFT for https://github.com/x402-foundation/x402/issues/3764 . Not posted. The owner reviews and posts it. -->

Still the case with `@x402/stellar` 2.34.0, from an OpenZeppelin `stellar-accounts` 0.8.0 smart account whose agent rule
has two policies: the `spending_limit` policy and a recipient allowlist of our own. Each emits one event
(`spending_limit_enforced`, `allowlist_enforced`), and `/verify` answers
`invalid_exact_stellar_payload_event_not_transfer`.

We tried the rule suggested in this issue on a local facilitator. It is one extra test before the existing checks: skip an
event only if it comes from an identified contract other than the asset, has a symbol name, and is not `transfer`, `mint`,
`burn` or `clawback`. Everything else goes through the current checks unchanged.

- Patch against 2.34.0: https://github.com/devorun/halyard/blob/main/patches/x402-stellar-2.34.0-policy-events.patch
- Tests: https://github.com/devorun/halyard/blob/main/scripts/x402/patched-verifier.test.ts

With it, on testnet:

- a payment inside the limit settles:
  https://stellar.expert/explorer/testnet/tx/0c63696c66b103b01e3e59c731a905e1521c972026df99433350179197731053
- a payment over the limit and a payment to a recipient that is not on the allowlist are still refused at `/verify`,
  because the policies make the simulation fail.

It also seems to fit the spec, which asks that the simulation events show no other balance changes, not that there are no
other events.

Fees for the payment above (native XLM SAC, two policies, Ed25519 signer): 340,043 stroops simulated, 293,236 charged, so the
default `maxTransactionFeeStroops` of 50,000 refuses it as well. The first payment on a new rule was 3,738,672 because of
one-time rent.

Testnet only, not audited.
