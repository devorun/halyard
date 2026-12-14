//! # Halyard smart account
//!
//! An OpenZeppelin smart account (`stellar-accounts` 0.8.0). Authorization is
//! entirely OpenZeppelin's `do_check_auth`; Halyard only chooses the rules.
//!
//! ## Owner rule (id 0, created by the constructor)
//!
//! - Context: `Default` (matches every call).
//! - Signer: `Signer::External(ml_dsa_verifier, sha256(ml_dsa_65_public_key))`.
//! - No policies, so the owner signature alone is required and sufficient.
//!
//! The account's own management functions (`add_context_rule`,
//! `remove_context_rule`, `add_signer`, `remove_signer`, `add_policy`,
//! `remove_policy`, ...) call `require_auth` on the account itself. That
//! context is `CallContract(this account)`, which only the `Default` owner
//! rule matches. Withdrawals outside the agent's limits also need the owner.
//!
//! ## Agent rule (added by the owner with `add_context_rule`)
//!
//! - Context: `CallContract(token)`, the native XLM SAC in Halyard.
//! - Signer: `Signer::External(ed25519_verifier, agent_ed25519_public_key)`.
//! - Policies:
//!   - spending limit (OpenZeppelin): `{ spending_limit, period_ledgers }`,
//!   - recipient allowlist (Halyard): `{ token, recipients }`.
//!
//! The owner revokes the agent with `remove_context_rule(agent_rule_id)`,
//! signed by the ML-DSA key. Both policies are uninstalled with it.
//!
//! Every signature (owner or agent) covers OpenZeppelin's 0.8.0 auth digest:
//! `sha256(xdr(AuthDigestPreimage { account, signature_payload, context_rule_ids }))`.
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
    /// Creates the owner rule: `Default` context, id 0, one external ML-DSA signer.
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
