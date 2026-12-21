//! # Halyard max-payment policy
//!
//! A policy for OpenZeppelin `stellar-accounts` 0.8.0 smart accounts. Attached
//! to a `CallContract(token)` context rule, it caps every single payment: it
//! admits only `token.transfer(from, to, amount)` calls where
//!
//! - the call targets the rule's `CallContract` address,
//! - the function is exactly `transfer` (`approve`, `burn`, `transfer_from`,
//!   ... are rejected),
//! - the arguments have the `(from, to, amount)` shape and `from` is the smart
//!   account itself,
//! - `0 < amount <= max_payment`.
//!
//! Anything it cannot decode is rejected. It does not look at `to`: which
//! recipients are allowed is the allowlist policy's job, and the total per
//! window is the spending limit's. The three policies are independent; the
//! agent rule passes only if every installed policy passes.
//!
//! One deployment serves any number of smart accounts. Storage is keyed by
//! `(smart account, context rule id)`. The cap is fixed at install time; to
//! change it, the owner replaces the agent rule (rule ids are never reused,
//! so the new rule starts with fresh policy storage).
//!
//! ## Signers
//!
//! When a context rule has policies, OpenZeppelin's `do_check_auth` leaves
//! signer validation to the policies. Like the allowlist policy, this policy
//! therefore requires that **every** signer of the rule authenticated (and
//! that the rule has at least one signer).
//!
//! ## Events
//!
//! `install` and `uninstall` publish an event; `enforce` publishes none, so a
//! payment costs no extra event (x402 verifiers inspect every event of a
//! payment).
#![no_std]

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, Address, Env, TryFromVal, Val, Vec,
};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, ContextRuleType, Signer},
};

const DAY_IN_LEDGERS: u32 = 17280;
/// TTL, in ledgers, that a read extends a stored cap to (same as the allowlist).
pub const MAX_PAYMENT_EXTEND_AMOUNT: u32 = 30 * DAY_IN_LEDGERS;
/// TTL, in ledgers, below which a read extends a stored cap.
pub const MAX_PAYMENT_TTL_THRESHOLD: u32 = MAX_PAYMENT_EXTEND_AMOUNT - DAY_IN_LEDGERS;

/// Installation parameters.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MaxPaymentParams {
    /// Largest amount one `transfer` may move, in the token's smallest unit.
    /// Must be greater than zero.
    pub max_payment: i128,
}

#[contracttype]
pub enum MaxPaymentStorageKey {
    /// Persistent. `(smart account, context rule id)` → cap (`i128`).
    MaxPayment(Address, u32),
}

/// Error codes start at 101 so they never collide with the allowlist
/// policy's (1–15) or OpenZeppelin's (3000+).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum MaxPaymentError {
    /// No cap for this smart account and context rule.
    NotInstalled = 101,
    /// A cap already exists for this smart account and context rule.
    AlreadyInstalled = 102,
    /// The context rule is not `CallContract(token)`.
    OnlyCallContractAllowed = 103,
    /// `max_payment` is zero or negative.
    InvalidMaxPayment = 104,
    /// The rule has no signers, or not all of its signers authenticated.
    NotAuthenticated = 105,
    /// The context is not a contract call on the rule's contract.
    WrongContract = 106,
    /// The function is not `transfer`.
    WrongFunction = 107,
    /// The call does not have the `(from, to, amount)` shape.
    MalformedArgs = 108,
    /// `from` is not the smart account.
    WrongSender = 109,
    /// `amount` is zero or negative.
    InvalidAmount = 110,
    /// `amount` is above the cap.
    MaxPaymentExceeded = 111,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MaxPaymentInstalled {
    #[topic]
    pub smart_account: Address,
    #[topic]
    pub context_rule_id: u32,
    pub max_payment: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MaxPaymentUninstalled {
    #[topic]
    pub smart_account: Address,
    #[topic]
    pub context_rule_id: u32,
}

#[contract]
pub struct MaxPaymentPolicy;

#[contractimpl]
impl Policy for MaxPaymentPolicy {
    type AccountParams = MaxPaymentParams;

    /// Panics unless the context is a `transfer` of at most the cap. See the crate docs.
    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();

        if context_rule.signers.is_empty()
            || authenticated_signers.len() != context_rule.signers.len()
            || !context_rule.signers.iter().all(|s| authenticated_signers.contains(&s))
        {
            panic_with_error!(e, MaxPaymentError::NotAuthenticated)
        }

        let max_payment = read(e, &smart_account, context_rule.id);

        let ContextRuleType::CallContract(rule_contract) = &context_rule.context_type else {
            panic_with_error!(e, MaxPaymentError::OnlyCallContractAllowed)
        };
        let Context::Contract(ContractContext { contract, fn_name, args }) = context else {
            panic_with_error!(e, MaxPaymentError::WrongContract)
        };
        if contract != *rule_contract {
            panic_with_error!(e, MaxPaymentError::WrongContract)
        }
        if fn_name != symbol_short!("transfer") {
            panic_with_error!(e, MaxPaymentError::WrongFunction)
        }
        if args.len() != 3 {
            panic_with_error!(e, MaxPaymentError::MalformedArgs)
        }
        let from: Address = arg(e, &args, 0);
        if from != smart_account {
            panic_with_error!(e, MaxPaymentError::WrongSender)
        }
        let amount: i128 = arg(e, &args, 2);
        if amount <= 0 {
            panic_with_error!(e, MaxPaymentError::InvalidAmount)
        }
        if amount > max_payment {
            panic_with_error!(e, MaxPaymentError::MaxPaymentExceeded)
        }
    }

    /// Stores the cap for `(smart_account, context_rule.id)`.
    fn install(
        e: &Env,
        install_params: MaxPaymentParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();

        if !matches!(context_rule.context_type, ContextRuleType::CallContract(_)) {
            panic_with_error!(e, MaxPaymentError::OnlyCallContractAllowed)
        }
        if install_params.max_payment <= 0 {
            panic_with_error!(e, MaxPaymentError::InvalidMaxPayment)
        }
        let key = MaxPaymentStorageKey::MaxPayment(smart_account.clone(), context_rule.id);
        if e.storage().persistent().has(&key) {
            panic_with_error!(e, MaxPaymentError::AlreadyInstalled)
        }
        e.storage().persistent().set(&key, &install_params.max_payment);
        e.storage().persistent().extend_ttl(&key, MAX_PAYMENT_TTL_THRESHOLD, MAX_PAYMENT_EXTEND_AMOUNT);

        MaxPaymentInstalled {
            smart_account,
            context_rule_id: context_rule.id,
            max_payment: install_params.max_payment,
        }
        .publish(e);
    }

    /// Removes the cap. Panics if it is not installed.
    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();

        let key = MaxPaymentStorageKey::MaxPayment(smart_account.clone(), context_rule.id);
        if !e.storage().persistent().has(&key) {
            panic_with_error!(e, MaxPaymentError::NotInstalled)
        }
        e.storage().persistent().remove(&key);

        MaxPaymentUninstalled { smart_account, context_rule_id: context_rule.id }.publish(e);
    }
}

#[contractimpl]
impl MaxPaymentPolicy {
    /// Returns the per-payment cap of a smart account's context rule.
    pub fn get_max_payment(e: &Env, context_rule_id: u32, smart_account: Address) -> i128 {
        read(e, &smart_account, context_rule_id)
    }
}

fn read(e: &Env, smart_account: &Address, context_rule_id: u32) -> i128 {
    let key = MaxPaymentStorageKey::MaxPayment(smart_account.clone(), context_rule_id);
    let max_payment: i128 = e
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, MaxPaymentError::NotInstalled));
    e.storage().persistent().extend_ttl(&key, MAX_PAYMENT_TTL_THRESHOLD, MAX_PAYMENT_EXTEND_AMOUNT);
    max_payment
}

fn arg<T: TryFromVal<Env, Val>>(e: &Env, args: &Vec<Val>, index: u32) -> T {
    args.get(index)
        .and_then(|v| T::try_from_val(e, &v).ok())
        .unwrap_or_else(|| panic_with_error!(e, MaxPaymentError::MalformedArgs))
}

#[cfg(test)]
mod test;
