//! Unit tests for the allowlist policy, called directly (not through an account).
//!
//! The policy requires the smart account's authorization. Tests call it from
//! inside a registered stand-in account contract (`as_contract`), so the
//! account is the direct invoker and `require_auth` passes without any auth
//! mocking. Tests that call the policy from outside show that a third party
//! cannot install or uninstall an allowlist.
extern crate std;

use soroban_sdk::{
    auth::{Context, ContractContext, CreateContractHostFnContext, ContractExecutable},
    contract, symbol_short,
    testutils::{Address as _, BytesN as _, MuxedAddress as _},
    vec, Address, Bytes, BytesN, Env, Error, IntoVal, MuxedAddress, String, Symbol, Val, Vec,
};
use stellar_accounts::{
    policies::PolicyClient,
    smart_account::{ContextRule, ContextRuleType, Signer},
};

use crate::{AllowlistData, AllowlistError, AllowlistParams, AllowlistPolicy, AllowlistPolicyClient, MAX_RECIPIENTS};

/// Stand-in for a smart account: only needs to exist so `as_contract` can run in it.
#[contract]
struct StandInAccount;

struct Setup {
    e: Env,
    policy: Address,
    account: Address,
    token: Address,
    a: Address,
    b: Address,
    signer: Signer,
}

fn setup() -> Setup {
    let e = Env::default();
    let policy = e.register(AllowlistPolicy, ());
    let account = e.register(StandInAccount, ());
    let token = Address::generate(&e);
    // Recipients are account (G...) addresses: only accounts can be multiplexed.
    let a = MuxedAddress::generate(&e).address();
    let b = MuxedAddress::generate(&e).address();
    let signer = Signer::External(Address::generate(&e), Bytes::from_array(&e, &[7u8; 32]));
    Setup { e, policy, account, token, a, b, signer }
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

fn params(s: &Setup) -> AllowlistParams {
    AllowlistParams { token: s.token.clone(), recipients: vec![&s.e, s.a.clone(), s.b.clone()] }
}

fn client(s: &Setup) -> AllowlistPolicyClient<'_> {
    AllowlistPolicyClient::new(&s.e, &s.policy)
}

fn install(s: &Setup, p: &AllowlistParams, r: &ContextRule) -> Result<(), Error> {
    s.e.as_contract(&s.account, || client(s).try_install(p, r, &s.account))
        .map(|ok| ok.unwrap())
        .map_err(|err| err.unwrap())
}

fn installed() -> Setup {
    let s = setup();
    install(&s, &params(&s), &agent_rule(&s)).unwrap();
    s
}

fn call(s: &Setup, contract: &Address, fn_name: &str, args: Vec<Val>) -> Context {
    Context::Contract(ContractContext {
        contract: contract.clone(),
        fn_name: Symbol::new(&s.e, fn_name),
        args,
    })
}

fn transfer<T: IntoVal<Env, Val>>(s: &Setup, to: T, amount: i128) -> Context {
    let args = (s.account.clone(), to, amount).into_val(&s.e);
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

fn err(code: AllowlistError) -> Result<(), Error> {
    Err(Error::from_contract_error(code as u32))
}

// ---------------------------------------------------------------- install

#[test]
fn install_stores_token_and_recipients_per_account_and_rule() {
    let s = installed();
    let data = client(&s).get_allowlist(&1, &s.account);
    assert_eq!(data, AllowlistData { token: s.token.clone(), recipients: vec![&s.e, s.a.clone(), s.b.clone()] });

    // Same account, other rule id: nothing installed.
    let other_rule = client(&s).try_get_allowlist(&2, &s.account);
    assert_eq!(other_rule.err().unwrap().unwrap(), Error::from_contract_error(AllowlistError::NotInstalled as u32));
}

#[test]
fn install_is_isolated_between_accounts() {
    let s = installed();
    let other_account = s.e.register(StandInAccount, ());
    let only_c = AllowlistParams { token: s.token.clone(), recipients: vec![&s.e, Address::generate(&s.e)] };
    s.e.as_contract(&other_account, || client(&s).install(&only_c, &agent_rule(&s), &other_account));

    assert_eq!(client(&s).get_allowlist(&1, &s.account).recipients.len(), 2);
    assert_eq!(client(&s).get_allowlist(&1, &other_account).recipients, only_c.recipients);
}

#[test]
fn install_rejects_a_default_rule() {
    let s = setup();
    let r = rule(&s, 0, ContextRuleType::Default);
    assert_eq!(install(&s, &params(&s), &r), err(AllowlistError::OnlyCallContractAllowed));
}

#[test]
fn install_rejects_a_token_that_is_not_the_rules_contract() {
    let s = setup();
    let mut p = params(&s);
    p.token = Address::generate(&s.e);
    assert_eq!(install(&s, &p, &agent_rule(&s)), err(AllowlistError::TokenMismatch));
}

#[test]
fn install_accepts_20_recipients_and_rejects_21() {
    fn n_recipients(s: &Setup, n: u32) -> AllowlistParams {
        let mut p = AllowlistParams { token: s.token.clone(), recipients: Vec::new(&s.e) };
        for _ in 0..n {
            p.recipients.push_back(Address::generate(&s.e));
        }
        p
    }
    let s = setup();
    assert_eq!(install(&s, &n_recipients(&s, MAX_RECIPIENTS), &agent_rule(&s)), Ok(()));

    let s = setup();
    assert_eq!(
        install(&s, &n_recipients(&s, MAX_RECIPIENTS + 1), &agent_rule(&s)),
        err(AllowlistError::TooManyRecipients)
    );
}

#[test]
fn install_rejects_a_duplicate_recipient() {
    let s = setup();
    let p = AllowlistParams { token: s.token.clone(), recipients: vec![&s.e, s.a.clone(), s.a.clone()] };
    assert_eq!(install(&s, &p, &agent_rule(&s)), err(AllowlistError::DuplicateRecipient));
}

#[test]
fn install_rejects_a_muxed_recipient_in_the_list() {
    // Build the params with a muxed entry and pass them as a raw `Val`
    // through OpenZeppelin's generic `PolicyClient`, as an account would.
    let s = setup();
    let muxed = MuxedAddress::new(s.a.clone(), 42);
    let recipients: Vec<Val> = vec![&s.e, s.b.clone().into_val(&s.e), muxed.into_val(&s.e)];
    let fields: soroban_sdk::Map<Symbol, Val> = soroban_sdk::map![
        &s.e,
        (Symbol::new(&s.e, "recipients"), recipients.to_val()),
        (Symbol::new(&s.e, "token"), s.token.to_val())
    ];
    let raw_params: Val = fields.to_val();
    let res = s.e.as_contract(&s.account, || {
        PolicyClient::new(&s.e, &s.policy).try_install(&raw_params, &agent_rule(&s), &s.account)
    });
    assert_eq!(res.err().unwrap().unwrap(), Error::from_contract_error(AllowlistError::InvalidRecipient as u32));
}

#[test]
fn install_twice_for_the_same_rule_is_rejected() {
    let s = installed();
    assert_eq!(install(&s, &params(&s), &agent_rule(&s)), err(AllowlistError::AlreadyInstalled));
}

#[test]
fn install_by_a_third_party_needs_the_accounts_auth() {
    // Called from the test, not from inside the account: no auth, no mocks.
    let s = setup();
    let res = client(&s).try_install(&params(&s), &agent_rule(&s), &s.account);
    assert!(res.is_err());
    assert!(client(&s).try_get_allowlist(&1, &s.account).is_err());
}

// ---------------------------------------------------------------- enforce

#[test]
fn enforce_accepts_a_transfer_to_a_listed_recipient() {
    let s = installed();
    assert_eq!(enforce(&s, &transfer(&s, s.a.clone(), 20)), Ok(()));
    assert_eq!(enforce(&s, &transfer(&s, s.b.clone(), 1)), Ok(()));
}

#[test]
fn enforce_accepts_a_listed_recipient_passed_as_an_unmuxed_muxed_address() {
    // SAC `transfer` takes `to: MuxedAddress`; a plain address in that slot
    // is still an `AddressObject`, so it is allowed.
    let s = installed();
    let plain: MuxedAddress = s.a.clone().into();
    assert_eq!(enforce(&s, &transfer(&s, plain, 5)), Ok(()));
}

#[test]
fn enforce_rejects_an_unlisted_recipient() {
    let s = installed();
    let c = Address::generate(&s.e);
    assert_eq!(enforce(&s, &transfer(&s, c, 5)), err(AllowlistError::RecipientNotAllowed));
}

#[test]
fn enforce_rejects_a_muxed_variant_of_a_listed_recipient() {
    let s = installed();
    let muxed = MuxedAddress::new(s.a.clone(), 7);
    assert_eq!(enforce(&s, &transfer(&s, muxed, 5)), err(AllowlistError::MuxedOrInvalidRecipient));
}

#[test]
fn enforce_rejects_a_recipient_that_is_not_an_address() {
    let s = installed();
    let not_an_address = BytesN::<32>::random(&s.e);
    assert_eq!(enforce(&s, &transfer(&s, not_an_address, 5)), err(AllowlistError::MuxedOrInvalidRecipient));
}

#[test]
fn enforce_rejects_zero_and_negative_amounts() {
    let s = installed();
    assert_eq!(enforce(&s, &transfer(&s, s.a.clone(), 0)), err(AllowlistError::InvalidAmount));
    assert_eq!(enforce(&s, &transfer(&s, s.a.clone(), -1)), err(AllowlistError::InvalidAmount));
}

#[test]
fn enforce_rejects_other_token_functions() {
    let s = installed();
    let e = &s.e;
    let approve = call(&s, &s.token, "approve", (s.account.clone(), s.a.clone(), 5_i128, 100_u32).into_val(e));
    let burn = call(&s, &s.token, "burn", (s.account.clone(), 5_i128).into_val(e));
    let transfer_from =
        call(&s, &s.token, "transfer_from", (s.a.clone(), s.account.clone(), s.a.clone(), 5_i128).into_val(e));
    assert_eq!(enforce(&s, &approve), err(AllowlistError::WrongFunction));
    assert_eq!(enforce(&s, &burn), err(AllowlistError::WrongFunction));
    assert_eq!(enforce(&s, &transfer_from), err(AllowlistError::WrongFunction));
}

#[test]
fn enforce_rejects_a_transfer_on_another_contract() {
    let s = installed();
    let other_token = Address::generate(&s.e);
    let ctx = call(&s, &other_token, "transfer", (s.account.clone(), s.a.clone(), 5_i128).into_val(&s.e));
    assert_eq!(enforce(&s, &ctx), err(AllowlistError::WrongContract));
}

#[test]
fn enforce_rejects_a_contract_creation_context() {
    let s = installed();
    let ctx = Context::CreateContractHostFn(CreateContractHostFnContext {
        executable: ContractExecutable::Wasm(BytesN::random(&s.e)),
        salt: BytesN::random(&s.e),
    });
    assert_eq!(enforce(&s, &ctx), err(AllowlistError::WrongContract));
}

#[test]
fn enforce_rejects_a_transfer_from_another_address() {
    let s = installed();
    let ctx = call(&s, &s.token, "transfer", (s.b.clone(), s.a.clone(), 5_i128).into_val(&s.e));
    assert_eq!(enforce(&s, &ctx), err(AllowlistError::WrongSender));
}

#[test]
fn enforce_rejects_malformed_transfer_args() {
    let s = installed();
    let two_args = call(&s, &s.token, "transfer", (s.account.clone(), s.a.clone()).into_val(&s.e));
    let four_args = call(&s, &s.token, "transfer", (s.account.clone(), s.a.clone(), 5_i128, 1_u32).into_val(&s.e));
    let amount_not_i128 = call(&s, &s.token, "transfer", (s.account.clone(), s.a.clone(), 5_u32).into_val(&s.e));
    assert_eq!(enforce(&s, &two_args), err(AllowlistError::MalformedArgs));
    assert_eq!(enforce(&s, &four_args), err(AllowlistError::MalformedArgs));
    assert_eq!(enforce(&s, &amount_not_i128), err(AllowlistError::MalformedArgs));
}

#[test]
fn enforce_requires_every_rule_signer_to_be_authenticated() {
    let s = installed();
    let e = &s.e;
    let ctx = transfer(&s, s.a.clone(), 5);
    let second = Signer::External(Address::generate(e), Bytes::from_array(e, &[9u8; 32]));
    let mut two_signer_rule = agent_rule(&s);
    two_signer_rule.signers.push_back(second.clone());

    assert_eq!(enforce_with(&s, &ctx, &Vec::new(e), &agent_rule(&s)), err(AllowlistError::NotAuthenticated));
    assert_eq!(
        enforce_with(&s, &ctx, &vec![e, s.signer.clone()], &two_signer_rule),
        err(AllowlistError::NotAuthenticated)
    );
    assert_eq!(enforce_with(&s, &ctx, &vec![e, s.signer.clone(), second], &two_signer_rule), Ok(()));

    let mut no_signer_rule = agent_rule(&s);
    no_signer_rule.signers = Vec::new(e);
    assert_eq!(enforce_with(&s, &ctx, &Vec::new(e), &no_signer_rule), err(AllowlistError::NotAuthenticated));
}

#[test]
fn enforce_fails_when_not_installed() {
    let s = setup();
    assert_eq!(enforce(&s, &transfer(&s, s.a.clone(), 5)), err(AllowlistError::NotInstalled));
}

#[test]
fn enforce_by_a_third_party_needs_the_accounts_auth() {
    let s = installed();
    let res = client(&s).try_enforce(&transfer(&s, s.a.clone(), 5), &vec![&s.e, s.signer.clone()], &agent_rule(&s), &s.account);
    assert!(res.is_err());
}

// ---------------------------------------------------------------- uninstall

#[test]
fn uninstall_clears_storage() {
    let s = installed();
    s.e.as_contract(&s.account, || client(&s).uninstall(&agent_rule(&s), &s.account));
    assert_eq!(
        client(&s).try_get_allowlist(&1, &s.account).err().unwrap().unwrap(),
        Error::from_contract_error(AllowlistError::NotInstalled as u32)
    );
    assert_eq!(enforce(&s, &transfer(&s, s.a.clone(), 5)), err(AllowlistError::NotInstalled));
    // It can be installed again afterwards.
    assert_eq!(install(&s, &params(&s), &agent_rule(&s)), Ok(()));
}

#[test]
fn uninstall_when_not_installed_fails() {
    let s = setup();
    let res = s.e.as_contract(&s.account, || client(&s).try_uninstall(&agent_rule(&s), &s.account));
    assert_eq!(res.err().unwrap().unwrap(), Error::from_contract_error(AllowlistError::NotInstalled as u32));
}

#[test]
fn uninstall_by_a_third_party_needs_the_accounts_auth() {
    let s = installed();
    assert!(client(&s).try_uninstall(&agent_rule(&s), &s.account).is_err());
    assert_eq!(client(&s).get_allowlist(&1, &s.account).recipients.len(), 2);
}

#[test]
fn transfer_symbol_is_the_exact_name() {
    // Guards the `symbol_short!` comparison against a typo.
    assert_eq!(symbol_short!("transfer"), Symbol::new(&Env::default(), "transfer"));
}
