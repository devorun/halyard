//! # Spending limit policy (agent rule)
//!
//! OpenZeppelin's `examples/multisig-smart-account/spending-limit-policy`
//! contract (stellar-contracts v0.8.0, MIT) on top of the audited
//! `stellar_accounts::policies::spending_limit` module. See
//! `THIRD_PARTY_NOTICES.md`. Halyard does not change its logic.
//!
//! Install parameters: `SpendingLimitAccountParams { spending_limit,
//! period_ledgers }`. Both are chosen when the agent rule is created; no
//! window is hard-coded. On testnet a ledger closes every 5 s, so 120 ledgers
//! is about 10 minutes (see `docs/SPIKE.md`).
//!
//! Note: `spending_limit::enforce` lets a zero-amount transfer through without
//! recording it. Halyard's allowlist policy rejects `amount <= 0`, so the
//! agent rule as a whole rejects it.
#![no_std]

use soroban_sdk::{auth::Context, contract, contractimpl, Address, Env, Vec};
use stellar_accounts::{
    policies::{spending_limit, Policy},
    smart_account::{ContextRule, Signer},
};

pub use stellar_accounts::policies::spending_limit::{
    SpendingLimitAccountParams, SpendingLimitData, SpendingLimitError,
};

#[contract]
pub struct SpendingLimitPolicy;

#[contractimpl]
impl Policy for SpendingLimitPolicy {
    type AccountParams = SpendingLimitAccountParams;

    /// Records the transfer amount and panics if the rolling-window total
    /// would exceed the limit.
    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        spending_limit::enforce(e, &context, &authenticated_signers, &context_rule, &smart_account)
    }

    /// Stores the limit and window for the context rule.
    fn install(
        e: &Env,
        install_params: SpendingLimitAccountParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        spending_limit::install(e, &install_params, &context_rule, &smart_account)
    }

    /// Removes the limit and spending history for the context rule.
    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        spending_limit::uninstall(e, &context_rule, &smart_account)
    }
}

#[contractimpl]
impl SpendingLimitPolicy {
    /// Returns the limit, window and spending history of a context rule.
    pub fn get_spending_limit_data(
        e: Env,
        context_rule_id: u32,
        smart_account: Address,
    ) -> SpendingLimitData {
        spending_limit::get_spending_limit_data(&e, context_rule_id, &smart_account)
    }

    /// Changes the limit. Requires the smart account's authorization.
    pub fn set_spending_limit(
        e: Env,
        spending_limit: i128,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        spending_limit::set_spending_limit(&e, spending_limit, &context_rule, &smart_account)
    }
}
