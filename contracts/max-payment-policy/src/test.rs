//! Unit tests for the max-payment policy, called directly (not through an account).
//!
//! Like the allowlist tests, the policy is called from inside a registered
//! stand-in account contract (`as_contract`), so the account is the direct
//! invoker and `require_auth` passes without auth mocking. Calls from outside
//! show that a third party cannot install, enforce or uninstall. The real
//! `__check_auth` path is covered in `account/tests/max_payment.rs`.
extern crate std;

use soroban_sdk::{
    auth::{Context, ContractContext, ContractExecutable, CreateContractHostFnContext},
    contract, symbol_short,
    testutils::{Address as _, BytesN as _},
    vec, Address, Bytes, BytesN, Env, Error, IntoVal, String, Symbol, Val, Vec,
};
use stellar_accounts::smart_account::{ContextRule, ContextRuleType, Signer};

use crate::{MaxPaymentError, MaxPaymentParams, MaxPaymentPolicy, MaxPaymentPolicyClient};

const CAP: i128 = 30;

/// Stand-in for a smart account: only needs to exist so `as_contract` can run in it.
#[contract]
struct StandInAccount;

struct Setup {
    e: Env,
    policy: Address,
    account: Address,
    token: Address,
    to: Address,
    signer: Signer,
}

fn setup() -> Setup {
    let e = Env::default();
    let policy = e.register(MaxPaymentPolicy, ());
    let account = e.register(StandInAccount, ());
    let token = Address::generate(&e);
    let to = Address::generate(&e);
    let signer = Signer::External(Address::generate(&e), Bytes::from_array(&e, &[7u8; 32]));
    Setup { e, policy, account, token, to, signer }
}

fn rule(s: &Setup, id: u32, context_type: ContextRuleType) -> ContextRule {
    let e = &s.e;
    ContextRule {
        id,
        context_type,
        name: String::from_str(e, "agent"),
        signers: vec![e, s.signer.clone()],
        signer_ids: vec![e, 0u32],
        policies: vec![e, s.policy.clone()],
        policy_ids: vec![e, 0u32],
        valid_until: None,
    }
}

fn agent_rule(s: &Setup) -> ContextRule {
    rule(s, 1, ContextRuleType::CallContract(s.token.clone()))
}

fn client(s: &Setup) -> MaxPaymentPolicyClient<'_> {
    MaxPaymentPolicyClient::new(&s.e, &s.policy)
}

fn install(s: &Setup, max_payment: i128, r: &ContextRule) -> Result<(), Error> {
    s.e.as_contract(&s.account, || client(s).try_install(&MaxPaymentParams { max_payment }, r, &s.account))
        .map(|ok| ok.unwrap())
        .map_err(|err| err.unwrap())
}

fn installed_with(max_payment: i128) -> Setup {
    let s = setup();
    install(&s, max_payment, &agent_rule(&s)).unwrap();
    s
}

fn installed() -> Setup {
    installed_with(CAP)
}

fn call(s: &Setup, contract: &Address, fn_name: &str, args: Vec<Val>) -> Context {
    Context::Contract(ContractContext { contract: contract.clone(), fn_name: Symbol::new(&s.e, fn_name), args })
}

fn transfer(s: &Setup, amount: i128) -> Context {
    let args = (s.account.clone(), s.to.clone(), amount).into_val(&s.e);
    call(s, &s.token, "transfer", args)
}

fn enforce_with(s: &Setup, ctx: &Context, signers: &Vec<Signer>, r: &ContextRule) -> Result<(), Error> {
    s.e.as_contract(&s.account, || client(s).try_enforce(ctx, signers, r, &s.account))
        .map(|ok| ok.unwrap())
        .map_err(|err| err.unwrap())
}

fn enforce(s: &Setup, ctx: &Context) -> Result<(), Error> {
    enforce_with(s, ctx, &vec![&s.e, s.signer.clone()], &agent_rule(s))
}

fn err(code: MaxPaymentError) -> Result<(), Error> {
    Err(Error::from_contract_error(code as u32))
}

// ---------------------------------------------------------------- install

#[test]
fn install_stores_the_cap_per_account_and_rule() {
    let s = installed();
    assert_eq!(client(&s).get_max_payment(&1, &s.account), CAP);
    // Same account, other rule id: nothing installed.
    let other_rule = client(&s).try_get_max_payment(&2, &s.account);
    assert_eq!(other_rule.err().unwrap().unwrap(), Error::from_contract_error(MaxPaymentError::NotInstalled as u32));
}

#[test]
fn install_is_isolated_between_accounts() {
    let s = installed();
    let other_account = s.e.register(StandInAccount, ());
    s.e.as_contract(&other_account, || {
        client(&s).install(&MaxPaymentParams { max_payment: 7 }, &agent_rule(&s), &other_account)
    });
    assert_eq!(client(&s).get_max_payment(&1, &s.account), CAP);
    assert_eq!(client(&s).get_max_payment(&1, &other_account), 7);
}

#[test]
fn install_rejects_a_default_rule() {
    let s = setup();
    let default_rule = rule(&s, 1, ContextRuleType::Default);
    assert_eq!(install(&s, CAP, &default_rule), err(MaxPaymentError::OnlyCallContractAllowed));
    let wasm_rule = rule(&s, 1, ContextRuleType::CreateContract(BytesN::random(&s.e)));
    assert_eq!(install(&s, CAP, &wasm_rule), err(MaxPaymentError::OnlyCallContractAllowed));
}

#[test]
fn install_rejects_zero_negative_and_i128_min() {
    let s = setup();
    for bad in [0, -1, i128::MIN] {
        assert_eq!(install(&s, bad, &agent_rule(&s)), err(MaxPaymentError::InvalidMaxPayment), "{bad}");
    }
    assert!(client(&s).try_get_max_payment(&1, &s.account).is_err());
}

#[test]
fn install_accepts_one_and_i128_max() {
    let s = setup();
    assert_eq!(install(&s, 1, &rule(&s, 1, ContextRuleType::CallContract(s.token.clone()))), Ok(()));
    assert_eq!(install(&s, i128::MAX, &rule(&s, 2, ContextRuleType::CallContract(s.token.clone()))), Ok(()));
    assert_eq!(client(&s).get_max_payment(&1, &s.account), 1);
    assert_eq!(client(&s).get_max_payment(&2, &s.account), i128::MAX);
}

#[test]
fn install_twice_for_the_same_rule_is_rejected() {
    let s = installed();
    assert_eq!(install(&s, 99, &agent_rule(&s)), err(MaxPaymentError::AlreadyInstalled));
    assert_eq!(client(&s).get_max_payment(&1, &s.account), CAP);
}

#[test]
fn install_by_a_third_party_needs_the_accounts_auth() {
    let s = setup();
    let res = client(&s).try_install(&MaxPaymentParams { max_payment: CAP }, &agent_rule(&s), &s.account);
    assert!(res.is_err());
    assert!(client(&s).try_get_max_payment(&1, &s.account).is_err());
}

// ---------------------------------------------------------------- enforce

#[test]
fn enforce_accepts_below_and_exactly_the_cap() {
    let s = installed();
    assert_eq!(enforce(&s, &transfer(&s, 1)), Ok(()));
    assert_eq!(enforce(&s, &transfer(&s, CAP - 1)), Ok(()));
    assert_eq!(enforce(&s, &transfer(&s, CAP)), Ok(()));
}

#[test]
fn enforce_rejects_one_unit_over_the_cap() {
    let s = installed();
    assert_eq!(enforce(&s, &transfer(&s, CAP + 1)), err(MaxPaymentError::MaxPaymentExceeded));
    assert_eq!(enforce(&s, &transfer(&s, i128::MAX)), err(MaxPaymentError::MaxPaymentExceeded));
}

#[test]
fn enforce_rejects_zero_negative_and_i128_min() {
    let s = installed();
    for bad in [0, -1, -CAP, i128::MIN] {
        assert_eq!(enforce(&s, &transfer(&s, bad)), err(MaxPaymentError::InvalidAmount), "{bad}");
    }
}

#[test]
fn enforce_at_the_i128_edges() {
    // Cap = i128::MAX: every positive amount passes, i128::MAX included.
    let s = installed_with(i128::MAX);
    assert_eq!(enforce(&s, &transfer(&s, i128::MAX)), Ok(()));
    assert_eq!(enforce(&s, &transfer(&s, 1)), Ok(()));
    assert_eq!(enforce(&s, &transfer(&s, 0)), err(MaxPaymentError::InvalidAmount));
    // Cap = 1: only 1 passes.
    let s = installed_with(1);
    assert_eq!(enforce(&s, &transfer(&s, 1)), Ok(()));
    assert_eq!(enforce(&s, &transfer(&s, 2)), err(MaxPaymentError::MaxPaymentExceeded));
}

#[test]
fn enforce_rejects_other_token_functions() {
    let s = installed();
    let e = &s.e;
    let approve = call(&s, &s.token, "approve", (s.account.clone(), s.to.clone(), 5_i128, 100_u32).into_val(e));
    let burn = call(&s, &s.token, "burn", (s.account.clone(), 5_i128).into_val(e));
    let transfer_from =
        call(&s, &s.token, "transfer_from", (s.to.clone(), s.account.clone(), s.to.clone(), 5_i128).into_val(e));
    // Same argument shape as transfer, different name.
    let mint = call(&s, &s.token, "mint", (s.account.clone(), s.to.clone(), 5_i128).into_val(e));
    for ctx in [approve, burn, transfer_from, mint] {
        assert_eq!(enforce(&s, &ctx), err(MaxPaymentError::WrongFunction));
    }
}

#[test]
fn enforce_rejects_a_transfer_on_another_contract() {
    let s = installed();
    let other_token = Address::generate(&s.e);
    let ctx = call(&s, &other_token, "transfer", (s.account.clone(), s.to.clone(), 5_i128).into_val(&s.e));
    assert_eq!(enforce(&s, &ctx), err(MaxPaymentError::WrongContract));
}

#[test]
fn enforce_rejects_a_contract_creation_context() {
    let s = installed();
    let ctx = Context::CreateContractHostFn(CreateContractHostFnContext {
        executable: ContractExecutable::Wasm(BytesN::random(&s.e)),
        salt: BytesN::random(&s.e),
    });
    assert_eq!(enforce(&s, &ctx), err(MaxPaymentError::WrongContract));
}

#[test]
fn enforce_rejects_a_rule_that_is_not_call_contract() {
    // install refuses such a rule; enforce refuses it too if it is ever handed one.
    let s = installed();
    let default_rule = rule(&s, 1, ContextRuleType::Default);
    let ctx = transfer(&s, 5);
    assert_eq!(enforce_with(&s, &ctx, &vec![&s.e, s.signer.clone()], &default_rule), err(MaxPaymentError::OnlyCallContractAllowed));
}

#[test]
fn enforce_rejects_a_transfer_from_another_address() {
    let s = installed();
    let ctx = call(&s, &s.token, "transfer", (s.to.clone(), s.account.clone(), 5_i128).into_val(&s.e));
    assert_eq!(enforce(&s, &ctx), err(MaxPaymentError::WrongSender));
}

#[test]
fn enforce_rejects_malformed_transfer_args() {
    let s = installed();
    let e = &s.e;
    let none = call(&s, &s.token, "transfer", Vec::new(e));
    let two_args = call(&s, &s.token, "transfer", (s.account.clone(), s.to.clone()).into_val(e));
    let four_args = call(&s, &s.token, "transfer", (s.account.clone(), s.to.clone(), 5_i128, 1_u32).into_val(e));
    let amount_u32 = call(&s, &s.token, "transfer", (s.account.clone(), s.to.clone(), 5_u32).into_val(e));
    let amount_u128 = call(&s, &s.token, "transfer", (s.account.clone(), s.to.clone(), 5_u128).into_val(e));
    let amount_i64 = call(&s, &s.token, "transfer", (s.account.clone(), s.to.clone(), 5_i64).into_val(e));
    let from_not_address = call(&s, &s.token, "transfer", (BytesN::<32>::random(e), s.to.clone(), 5_i128).into_val(e));
    for ctx in [none, two_args, four_args, amount_u32, amount_u128, amount_i64, from_not_address] {
        assert_eq!(enforce(&s, &ctx), err(MaxPaymentError::MalformedArgs));
    }
}

#[test]
fn enforce_requires_every_rule_signer_to_be_authenticated() {
    let s = installed();
    let e = &s.e;
    let ctx = transfer(&s, 5);
    let second = Signer::External(Address::generate(e), Bytes::from_array(e, &[9u8; 32]));
    let mut two_signer_rule = agent_rule(&s);
    two_signer_rule.signers.push_back(second.clone());

    assert_eq!(enforce_with(&s, &ctx, &Vec::new(e), &agent_rule(&s)), err(MaxPaymentError::NotAuthenticated));
    assert_eq!(
        enforce_with(&s, &ctx, &vec![e, s.signer.clone()], &two_signer_rule),
        err(MaxPaymentError::NotAuthenticated)
    );
    // An authenticated signer that is not the rule's does not count.
    let stranger = Signer::External(Address::generate(e), Bytes::from_array(e, &[3u8; 32]));
    assert_eq!(enforce_with(&s, &ctx, &vec![e, stranger], &agent_rule(&s)), err(MaxPaymentError::NotAuthenticated));
    assert_eq!(enforce_with(&s, &ctx, &vec![e, s.signer.clone(), second], &two_signer_rule), Ok(()));

    let mut no_signer_rule = agent_rule(&s);
    no_signer_rule.signers = Vec::new(e);
    assert_eq!(enforce_with(&s, &ctx, &Vec::new(e), &no_signer_rule), err(MaxPaymentError::NotAuthenticated));
}

#[test]
fn enforce_fails_when_not_installed() {
    let s = setup();
    assert_eq!(enforce(&s, &transfer(&s, 5)), err(MaxPaymentError::NotInstalled));
}

#[test]
fn enforce_by_a_third_party_needs_the_accounts_auth() {
    let s = installed();
    let res = client(&s).try_enforce(&transfer(&s, 5), &vec![&s.e, s.signer.clone()], &agent_rule(&s), &s.account);
    assert!(res.is_err());
}

// ---------------------------------------------------------------- uninstall

#[test]
fn uninstall_clears_storage() {
    let s = installed();
    s.e.as_contract(&s.account, || client(&s).uninstall(&agent_rule(&s), &s.account));
    assert_eq!(
        client(&s).try_get_max_payment(&1, &s.account).err().unwrap().unwrap(),
        Error::from_contract_error(MaxPaymentError::NotInstalled as u32)
    );
    assert_eq!(enforce(&s, &transfer(&s, 5)), err(MaxPaymentError::NotInstalled));
    // It can be installed again afterwards, with a new cap.
    assert_eq!(install(&s, 3, &agent_rule(&s)), Ok(()));
    assert_eq!(client(&s).get_max_payment(&1, &s.account), 3);
}

#[test]
fn uninstall_when_not_installed_fails() {
    let s = setup();
    let res = s.e.as_contract(&s.account, || client(&s).try_uninstall(&agent_rule(&s), &s.account));
    assert_eq!(res.err().unwrap().unwrap(), Error::from_contract_error(MaxPaymentError::NotInstalled as u32));
}

#[test]
fn uninstall_by_a_third_party_needs_the_accounts_auth() {
    let s = installed();
    assert!(client(&s).try_uninstall(&agent_rule(&s), &s.account).is_err());
    assert_eq!(client(&s).get_max_payment(&1, &s.account), CAP);
}

// ---------------------------------------------------------------- storage

#[test]
fn install_and_reads_keep_the_entry_alive_like_the_allowlist() {
    use soroban_sdk::testutils::storage::Persistent as _;
    use crate::{MaxPaymentStorageKey, MAX_PAYMENT_EXTEND_AMOUNT};
    let s = installed();
    let key = MaxPaymentStorageKey::MaxPayment(s.account.clone(), 1);
    let ttl = s.e.as_contract(&s.policy, || s.e.storage().persistent().get_ttl(&key));
    assert_eq!(ttl, MAX_PAYMENT_EXTEND_AMOUNT);
    // 30 days, the allowlist policy's value (compared directly in account/tests/max_payment.rs).
    assert_eq!(MAX_PAYMENT_EXTEND_AMOUNT, 30 * 17280);
}

#[test]
fn transfer_symbol_is_the_exact_name() {
    assert_eq!(symbol_short!("transfer"), Symbol::new(&Env::default(), "transfer"));
}
