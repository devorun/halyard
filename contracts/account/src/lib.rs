//! Halyard smart account — day-1 spike.
//!
//! An OpenZeppelin smart account (`stellar-accounts` 0.8.0) with a single
//! `Default` context rule whose only signer is an external ML-DSA signer:
//! `Signer::External(verifier, sha256(ml_dsa_public_key))`. No policies yet.
//!
//! Authorization is entirely OpenZeppelin's `do_check_auth`: the account builds
//! `AuthDigestPreimage { account, signature_payload, context_rule_ids }` and asks
//! the verifier to check the signature over `sha256(xdr(preimage))`.
#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractimpl,
    crypto::Hash,
    Address, BytesN, Env, Map, String, Val, Vec,
};
// `ContextRule`, `AuthDigestPreimage` and `Val` are used by the code that
// `#[contractimpl(contracttrait)]` generates for `SmartAccount`.
use stellar_accounts::smart_account::{
    self, AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType, Signer, SmartAccount,
    SmartAccountError,
};

#[contract]
pub struct HalyardAccount;

#[contractimpl]
impl HalyardAccount {
    /// Creates the `Default` context rule (id 0) with one external signer.
    ///
    /// * `verifier` - the ML-DSA verifier contract.
    /// * `key_data` - `sha256(public_key)` of the owner's ML-DSA key.
    pub fn __constructor(e: &Env, verifier: Address, key_data: BytesN<32>) {
        let signers = Vec::from_array(e, [Signer::External(verifier, key_data.into())]);
        smart_account::add_context_rule(
            e,
            &ContextRuleType::Default,
            &String::from_str(e, "owner"),
            None,
            &signers,
            &Map::new(e),
        );
    }
}

#[contractimpl]
impl CustomAccountInterface for HalyardAccount {
    type Error = SmartAccountError;
    type Signature = AuthPayload;

    fn __check_auth(
        e: Env,
        signature_payload: Hash<32>,
        signatures: AuthPayload,
        auth_contexts: Vec<Context>,
    ) -> Result<(), Self::Error> {
        smart_account::do_check_auth(&e, &signature_payload, &signatures, &auth_contexts)
    }
}

#[contractimpl(contracttrait)]
impl SmartAccount for HalyardAccount {}

#[cfg(test)]
mod test;
