//! Proof-of-concept tests for findings in `docs/REVIEW.md` (independent review,
//! 2026-12-20). They document current behaviour; they do not change it.
//!
//! - Owner set-up calls (`add_context_rule`, `remove_policy`) run under
//!   `mock_all_auths`: the owner path is not what these tests are about.
//!   After set-up the mocks are switched off with `set_auths(&[])`.
//! - Every agent check then runs the account's real `__check_auth`
//!   (OpenZeppelin `do_check_auth` → real Ed25519 verifier → policies) with a
//!   real Ed25519 signature over the 0.8.0 auth digest, through
//!   `try_invoke_contract_check_auth`. A passing check keeps its state changes
//!   (a recorded spend), exactly as in `agent_scenarios.rs`.
//! - The token is a plain generated address: `__check_auth` only sees the
//!   context, no token code runs.
extern crate std;

use ed25519_dalek::{Signer as _, SigningKey};
use halyard_account::HalyardAccount;
use halyard_allowlist_policy::{AllowlistParams, AllowlistPolicy};
use halyard_ed25519_verifier::Ed25519Verifier;
use halyard_spending_limit_policy::{
    SpendingLimitAccountParams, SpendingLimitError, SpendingLimitPolicy, SpendingLimitPolicyClient,
};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl, map,
    testutils::{Address as _, BytesN as _, Ledger as _, MuxedAddress as _},
    vec, Address, Bytes, BytesN, Env, Error, IntoVal, Map, MuxedAddress, String, Symbol, Val, Vec,
};
use stellar_accounts::smart_account::{AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType, Signer};

const LIMIT: i128 = 50;
const PERIOD_LEDGERS: u32 = 120;
const START_LEDGER: u32 = 1_000;
/// Test-only agent key (fixed bytes, never used outside tests).
const AGENT_TEST_KEY: [u8; 32] = [42u8; 32];

/// Owner verifier stand-in. The owner path is mocked; the contract only has
/// to exist for the constructor's duplicate-signer check.
#[contract]
struct StubOwnerVerifier;

#[contractimpl]
impl StubOwnerVerifier {
    pub fn verify(_e: Env, _hash: Bytes, _key_data: BytesN<32>, _sig_data: Bytes) -> bool {
        false
    }
    pub fn canonicalize_key(_e: Env, key_data: BytesN<32>) -> Bytes {
        key_data.into()
    }
    pub fn batch_canonicalize_key(e: Env, key_data: Vec<BytesN<32>>) -> Vec<Bytes> {
        Vec::from_iter(&e, key_data.iter().map(Bytes::from))
    }
}

struct Poc {
    e: Env,
    account: Address,
    token: Address,
    spending: Address,
    allowlist: Address,
    agent: Signer,
    agent_key: SigningKey,
    rule: u32,
    /// On the allowlist.
    a: Address,
    /// Not on the allowlist.
    c: Address,
}

fn setup() -> Poc {
    let e = Env::default();
    e.ledger().set_sequence_number(START_LEDGER);
    e.mock_all_auths();

    // The owner signer is never exercised here (owner calls are mocked).
    let owner_verifier = e.register(StubOwnerVerifier, ());
    let account = e.register(HalyardAccount, (owner_verifier, BytesN::<32>::random(&e)));
    let ed25519 = e.register(Ed25519Verifier, ());
    let agent_key = SigningKey::from_bytes(&AGENT_TEST_KEY);
    let agent = Signer::External(ed25519, Bytes::from_array(&e, agent_key.verifying_key().as_bytes()));
    let token = Address::generate(&e);
    let spending = e.register(SpendingLimitPolicy, ());
    let allowlist = e.register(AllowlistPolicy, ());
    // A is a G account, so a muxed M variant of it exists.
    let a = MuxedAddress::generate(&e).address();
    let c = Address::generate(&e);

    let mut policies: Map<Address, Val> = Map::new(&e);
    policies.set(
        spending.clone(),
        SpendingLimitAccountParams { spending_limit: LIMIT, period_ledgers: PERIOD_LEDGERS }.into_val(&e),
    );
    policies.set(
        allowlist.clone(),
        AllowlistParams { token: token.clone(), recipients: vec![&e, a.clone()] }.into_val(&e),
    );
    let args: Vec<Val> = (
        ContextRuleType::CallContract(token.clone()),
        String::from_str(&e, "agent"),
        Option::<u32>::None,
        vec![&e, agent.clone()],
        policies,
    )
        .into_val(&e);
    let rule: ContextRule = e.invoke_contract(&account, &Symbol::new(&e, "add_context_rule"), args);
    e.set_auths(&[]);

    Poc { e, account, token, spending, allowlist, agent, agent_key, rule: rule.id, a, c }
}

/// The agent signs `token.<fn_name>(args)` on its own rule; returns the error
/// the account's `__check_auth` fails with, or `None` if it passes.
fn agent_check(p: &Poc, fn_name: &str, args: Vec<Val>) -> Option<Error> {
    let e = &p.e;
    let signature_payload = BytesN::<32>::random(e);
    let rule_ids = vec![e, p.rule];
    let digest = AuthDigestPreimage {
        account: p.account.clone(),
        signature_payload: signature_payload.clone(),
        context_rule_ids: rule_ids.clone(),
    }
    .digest(e);
    let sig = Bytes::from_array(e, &p.agent_key.sign(&digest.to_array()).to_bytes());
    let payload: Val = AuthPayload { signers: map![e, (p.agent.clone(), sig)], context_rule_ids: rule_ids }.into_val(e);
    let context = Context::Contract(ContractContext {
        contract: p.token.clone(),
        fn_name: Symbol::new(e, fn_name),
        args,
    });
    match e.try_invoke_contract_check_auth::<Error>(&p.account, &signature_payload, payload, &vec![e, context]) {
        Ok(()) => None,
        Err(Ok(err)) => Some(err),
        Err(Err(err)) => panic!("unexpected invoke error {err:?}"),
    }
}

fn transfer_check<T: IntoVal<Env, Val>>(p: &Poc, to: T, amount: i128) -> Option<Error> {
    let args = (p.account.clone(), to, amount).into_val(&p.e);
    agent_check(p, "transfer", args)
}

fn code(err: u32) -> Option<Error> {
    Some(Error::from_contract_error(err))
}

/// REVIEW L-02. The allowlist crate docs say: "to change [the list] the
/// owner removes the policy and adds it again". Between those two owner
/// transactions the agent rule has only the spending limit, which checks no
/// recipient: the agent key can pay anyone (also muxed addresses) up to the
/// limit. Non-transfer functions stay blocked by the spending limit.
#[test]
fn review_l02_removing_the_allowlist_lets_the_agent_pay_anyone() {
    let p = setup();
    // Baseline: C (unlisted) and a muxed A are refused.
    assert_eq!(transfer_check(&p, p.c.clone(), 5), code(15));
    assert_eq!(transfer_check(&p, MuxedAddress::new(p.a.clone(), 7), 5), code(13));

    // Owner removes the allowlist policy (first half of "remove and add again").
    let rule: ContextRule = p.e.invoke_contract(&p.account, &Symbol::new(&p.e, "get_context_rule"), (p.rule,).into_val(&p.e));
    let pos = rule.policies.iter().position(|x| x == p.allowlist).expect("allowlist installed") as u32;
    let policy_id = rule.policy_ids.get(pos).unwrap();
    p.e.mock_all_auths();
    let _: Val = p.e.invoke_contract(
        &p.account,
        &Symbol::new(&p.e, "remove_policy"),
        (p.rule, policy_id).into_val(&p.e),
    );
    p.e.set_auths(&[]);

    // Now the agent key alone authorizes transfers to unlisted and muxed recipients.
    assert_eq!(transfer_check(&p, p.c.clone(), 20), None);
    assert_eq!(transfer_check(&p, MuxedAddress::new(p.a.clone(), 7), 20), None);
    // The spending limit still caps the total (40 of 50 used) ...
    assert_eq!(transfer_check(&p, p.c.clone(), 11), code(SpendingLimitError::SpendingLimitExceeded as u32));
    // ... and still refuses non-transfer functions.
    let approve: Vec<Val> = (p.account.clone(), p.c.clone(), 1_i128, 2_000_u32).into_val(&p.e);
    assert_eq!(agent_check(&p, "approve", approve), code(SpendingLimitError::NotAllowed as u32));
}

/// REVIEW L-05. OpenZeppelin's spending limit keeps at most 815 history
/// entries per window. Tiny transfers (1 stroop each) fill it and lock the rule
/// until entries age out, although almost the whole budget is left.
#[test]
fn review_l05_tiny_transfers_fill_the_history_and_lock_the_rule() {
    let p = setup();
    // Owner raises the limit, so only the history cap can stop the agent.
    let rule: ContextRule = p.e.invoke_contract(&p.account, &Symbol::new(&p.e, "get_context_rule"), (p.rule,).into_val(&p.e));
    p.e.mock_all_auths();
    SpendingLimitPolicyClient::new(&p.e, &p.spending).set_spending_limit(&1_000_000, &rule, &p.account);
    p.e.set_auths(&[]);
    for i in 0..815 {
        p.e.cost_estimate().budget().reset_unlimited();
        assert_eq!(transfer_check(&p, p.a.clone(), 1), None, "transfer {i}");
    }
    p.e.cost_estimate().budget().reset_unlimited();
    assert_eq!(transfer_check(&p, p.a.clone(), 1), code(SpendingLimitError::HistoryCapacityExceeded as u32));
    let data = SpendingLimitPolicyClient::new(&p.e, &p.spending).get_spending_limit_data(&p.rule, &p.account);
    assert_eq!(data.cached_total_spent, 815);
    assert_eq!(data.spending_limit - data.cached_total_spent, 999_185);

    // The rule unlocks only when the oldest entries leave the window.
    p.e.ledger().set_sequence_number(START_LEDGER + PERIOD_LEDGERS);
    p.e.cost_estimate().budget().reset_unlimited();
    assert_eq!(transfer_check(&p, p.a.clone(), 1), None);
}
