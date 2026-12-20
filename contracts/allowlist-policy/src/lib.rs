//! # Halyard recipient allowlist policy
//!
//! A policy for OpenZeppelin `stellar-accounts` 0.8.0 smart accounts. Attached
//! to a `CallContract(token)` context rule, it admits only
//! `token.transfer(from, to, amount)` calls where:
//!
//! - the call targets the token stored for the rule,
//! - the function is exactly `transfer` (`approve`, `burn`, `transfer_from`,
//!   ... are rejected),
//! - `from` is the smart account itself,
//! - `to` is a plain `Address`: muxed recipients (`M...` accounts, and
//!   `W...` muxed contracts) are rejected, even if their base address is
//!   listed,
//! - `amount > 0`,
//! - `to` is on the rule's allowlist (at most [`MAX_RECIPIENTS`] entries).
//!
//! One deployment serves any number of smart accounts. Storage is keyed by
//! `(smart account, context rule id)`. The list is fixed at install time.
//! To change it, the owner replaces the whole agent rule: remove the rule
//! (`remove_context_rule`, which uninstalls both policies with it) and add a
//! new agent rule with the new list. Rule ids are never reused, so the new
//! rule starts with fresh policy storage.
//!
//! This policy is what limits the recipients: while it is not installed on
//! the agent rule, the spending limit alone admits a transfer to any address.
//!
//! ## Signers
//!
//! When a context rule has policies, OpenZeppelin's `do_check_auth` leaves
//! signer validation to the policies. This policy therefore requires that
//! **every** signer of the rule authenticated (and that the rule has at least
//! one signer). It is not a replacement for a threshold policy on rules with
//! several signers.
//!
//! ## Attribution
//!
//! The enforcement checks follow the logic of OpenZeppelin's
//! `recipient_guard` policy (stellar-contracts PR #1008, MIT), used as a
//! reference only. See `THIRD_PARTY_NOTICES.md`.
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

/// Maximum number of recipients per context rule.
pub const MAX_RECIPIENTS: u32 = 20;

const DAY_IN_LEDGERS: u32 = 17280;
/// TTL, in ledgers, that a read extends an allowlist entry to.
pub const ALLOWLIST_EXTEND_AMOUNT: u32 = 30 * DAY_IN_LEDGERS;
/// TTL, in ledgers, below which a read extends an allowlist entry.
pub const ALLOWLIST_TTL_THRESHOLD: u32 = ALLOWLIST_EXTEND_AMOUNT - DAY_IN_LEDGERS;

/// Installation parameters.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowlistParams {
    /// The token contract the rule may call. Must equal the rule's
    /// `CallContract` address.
    pub token: Address,
    /// Allowed recipients: plain addresses, no duplicates, at most
    /// [`MAX_RECIPIENTS`].
    pub recipients: Vec<Address>,
}

/// Stored per `(smart account, context rule id)`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowlistData {
    pub token: Address,
    pub recipients: Vec<Address>,
}

#[contracttype]
pub enum AllowlistStorageKey {
    /// Persistent. `(smart account, context rule id)`.
    Allowlist(Address, u32),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AllowlistError {
    /// No allowlist for this smart account and context rule.
    NotInstalled = 1,
    /// An allowlist already exists for this smart account and context rule.
    AlreadyInstalled = 2,
    /// The context rule is not `CallContract(token)`.
    OnlyCallContractAllowed = 3,
    /// `params.token` differs from the rule's `CallContract` address.
    TokenMismatch = 4,
    /// More than [`MAX_RECIPIENTS`] recipients.
    TooManyRecipients = 5,
    /// The same recipient is listed twice.
    DuplicateRecipient = 6,
    /// A listed recipient is not a plain `Address` (for example muxed).
    InvalidRecipient = 7,
    /// The rule has no signers, or not all of its signers authenticated.
    NotAuthenticated = 8,
    /// The context is not a contract call on the rule's token.
    WrongContract = 9,
    /// The function is not `transfer`.
    WrongFunction = 10,
    /// The call does not have the `(from, to, amount)` shape.
    MalformedArgs = 11,
    /// `from` is not the smart account.
    WrongSender = 12,
    /// `to` is not a plain `Address` (muxed `M...` / `W...` or another type).
    MuxedOrInvalidRecipient = 13,
    /// `amount` is zero or negative.
    InvalidAmount = 14,
    /// `to` is not on the allowlist.
    RecipientNotAllowed = 15,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowlistInstalled {
    #[topic]
    pub smart_account: Address,
    #[topic]
    pub context_rule_id: u32,
    pub token: Address,
    pub recipients: Vec<Address>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowlistEnforced {
    #[topic]
    pub smart_account: Address,
    #[topic]
    pub context_rule_id: u32,
    pub recipient: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowlistUninstalled {
    #[topic]
    pub smart_account: Address,
    #[topic]
    pub context_rule_id: u32,
}

#[contract]
pub struct AllowlistPolicy;

#[contractimpl]
impl Policy for AllowlistPolicy {
    type AccountParams = AllowlistParams;

    /// Panics unless the context is an allowed `transfer`. See the crate docs.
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
            panic_with_error!(e, AllowlistError::NotAuthenticated)
        }

        let data = read(e, &smart_account, context_rule.id);

        let Context::Contract(ContractContext { contract, fn_name, args }) = context else {
            panic_with_error!(e, AllowlistError::WrongContract)
        };
        if contract != data.token {
            panic_with_error!(e, AllowlistError::WrongContract)
        }
        if fn_name != symbol_short!("transfer") {
            panic_with_error!(e, AllowlistError::WrongFunction)
        }
        if args.len() != 3 {
            panic_with_error!(e, AllowlistError::MalformedArgs)
        }

        let from: Address = arg(e, &args, 0, AllowlistError::MalformedArgs);
        if from != smart_account {
            panic_with_error!(e, AllowlistError::WrongSender)
        }
        // A muxed recipient is a `MuxedAddressObject`, not an `AddressObject`,
        // so it fails to decode as `Address` and is rejected here.
        let to: Address = arg(e, &args, 1, AllowlistError::MuxedOrInvalidRecipient);
        let amount: i128 = arg(e, &args, 2, AllowlistError::MalformedArgs);
        if amount <= 0 {
            panic_with_error!(e, AllowlistError::InvalidAmount)
        }
        if !data.recipients.contains(&to) {
            panic_with_error!(e, AllowlistError::RecipientNotAllowed)
        }

        AllowlistEnforced {
            smart_account,
            context_rule_id: context_rule.id,
            recipient: to,
            amount,
        }
        .publish(e);
    }

    /// Stores the allowlist for `(smart_account, context_rule.id)`.
    fn install(
        e: &Env,
        install_params: AllowlistParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();

        let ContextRuleType::CallContract(rule_contract) = &context_rule.context_type else {
            panic_with_error!(e, AllowlistError::OnlyCallContractAllowed)
        };
        if *rule_contract != install_params.token {
            panic_with_error!(e, AllowlistError::TokenMismatch)
        }
        let key = AllowlistStorageKey::Allowlist(smart_account.clone(), context_rule.id);
        if e.storage().persistent().has(&key) {
            panic_with_error!(e, AllowlistError::AlreadyInstalled)
        }
        if install_params.recipients.len() > MAX_RECIPIENTS {
            panic_with_error!(e, AllowlistError::TooManyRecipients)
        }
        // `Vec<Address>` decodes lazily: check every element is a plain address.
        let mut recipients: Vec<Address> = Vec::new(e);
        for recipient in install_params.recipients.try_iter() {
            let recipient =
                recipient.unwrap_or_else(|_| panic_with_error!(e, AllowlistError::InvalidRecipient));
            if recipients.contains(&recipient) {
                panic_with_error!(e, AllowlistError::DuplicateRecipient)
            }
            recipients.push_back(recipient);
        }

        let data = AllowlistData { token: install_params.token, recipients };
        e.storage().persistent().set(&key, &data);
        e.storage().persistent().extend_ttl(&key, ALLOWLIST_TTL_THRESHOLD, ALLOWLIST_EXTEND_AMOUNT);

        AllowlistInstalled {
            smart_account,
            context_rule_id: context_rule.id,
            token: data.token,
            recipients: data.recipients,
        }
        .publish(e);
    }

    /// Removes the allowlist. Panics if it is not installed.
    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();

        let key = AllowlistStorageKey::Allowlist(smart_account.clone(), context_rule.id);
        if !e.storage().persistent().has(&key) {
            panic_with_error!(e, AllowlistError::NotInstalled)
        }
        e.storage().persistent().remove(&key);

        AllowlistUninstalled { smart_account, context_rule_id: context_rule.id }.publish(e);
    }
}

#[contractimpl]
impl AllowlistPolicy {
    /// Returns the token and recipients of a smart account's context rule.
    pub fn get_allowlist(e: &Env, context_rule_id: u32, smart_account: Address) -> AllowlistData {
        read(e, &smart_account, context_rule_id)
    }
}

fn read(e: &Env, smart_account: &Address, context_rule_id: u32) -> AllowlistData {
    let key = AllowlistStorageKey::Allowlist(smart_account.clone(), context_rule_id);
    let data: AllowlistData = e
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, AllowlistError::NotInstalled));
    e.storage().persistent().extend_ttl(&key, ALLOWLIST_TTL_THRESHOLD, ALLOWLIST_EXTEND_AMOUNT);
    data
}

fn arg<T: TryFromVal<Env, Val>>(e: &Env, args: &Vec<Val>, index: u32, err: AllowlistError) -> T {
    args.get(index)
        .and_then(|v| T::try_from_val(e, &v).ok())
        .unwrap_or_else(|| panic_with_error!(e, err))
}

#[cfg(test)]
mod test;
