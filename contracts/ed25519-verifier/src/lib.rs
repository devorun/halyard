//! # Ed25519 verifier (agent signer)
//!
//! A stateless verifier contract for `Signer::External(this, ed25519_public_key)`.
//! It is OpenZeppelin's `examples/multisig-smart-account/ed25519-verifier`
//! contract (stellar-contracts v0.8.0, MIT) on top of the audited
//! `stellar_accounts::verifiers::ed25519` module. See `THIRD_PARTY_NOTICES.md`.
//!
//! - `key_data`: the 32-byte Ed25519 public key.
//! - `sig_data`: the 64-byte signature over the smart account's 0.8.0 auth
//!   digest (`sha256(xdr(AuthDigestPreimage))`).
//! - An invalid signature traps inside the `ed25519_verify` host function.
#![no_std]

use soroban_sdk::{contract, contractimpl, Bytes, BytesN, Env, Vec};
use stellar_accounts::verifiers::{ed25519, Verifier};

#[contract]
pub struct Ed25519Verifier;

#[contractimpl]
impl Verifier for Ed25519Verifier {
    type KeyData = BytesN<32>;
    type SigData = BytesN<64>;

    /// Verifies `sig_data` over `hash` with the public key `key_data`.
    fn verify(e: &Env, hash: Bytes, key_data: BytesN<32>, sig_data: BytesN<64>) -> bool {
        ed25519::verify(e, &hash, &key_data, &sig_data)
    }

    /// Returns the canonical bytes of an Ed25519 public key.
    fn canonicalize_key(e: &Env, key_data: BytesN<32>) -> Bytes {
        ed25519::canonicalize_key(e, &key_data)
    }

    /// Canonicalizes a batch of Ed25519 public keys.
    fn batch_canonicalize_key(e: &Env, key_data: Vec<BytesN<32>>) -> Vec<Bytes> {
        ed25519::batch_canonicalize_key(e, &key_data)
    }
}
