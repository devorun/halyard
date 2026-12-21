//! Max-payment policy on a real Halyard account.
//!
//! Same method as `agent_scenarios.rs`: **no auth mocking on the account**.
//! Every agent call carries a hand-built `SorobanAuthorizationEntry` with a
//! real Ed25519 signature over OpenZeppelin's 0.8.0 auth digest, so the host
//! runs the account's `__check_auth` → `do_check_auth` → Ed25519 verifier →
//! every policy of the rule. The owner signs with a MOCK ML-DSA verifier (the
//! soroban-sdk 28 test host has no ML-DSA host functions); see
//! `agent_scenarios.rs` for why that keeps the owner path honest. The token is
//! a test Stellar Asset Contract for an issued asset.
//!
//! A rejected transaction only surfaces the host's generic error, so every
//! rejection is also run straight through `__check_auth`
//! (`try_invoke_contract_check_auth`) to assert the exact contract error.
//! When more than one policy refuses a call, whichever runs first reports
//! (policy order follows the policy addresses), and the test accepts either.
extern crate std;

use std::{cell::Cell, rc::Rc, string::String as StdString};

use ed25519_dalek::{Signer as _, SigningKey};
use halyard_account::HalyardAccount;
use halyard_allowlist_policy::{AllowlistError, AllowlistParams, AllowlistPolicy, ALLOWLIST_EXTEND_AMOUNT};
use halyard_ed25519_verifier::Ed25519Verifier;
use halyard_max_payment_policy::{
    MaxPaymentError, MaxPaymentParams, MaxPaymentPolicy, MaxPaymentPolicyClient, MAX_PAYMENT_EXTEND_AMOUNT,
};
use halyard_spending_limit_policy::{SpendingLimitAccountParams, SpendingLimitError, SpendingLimitPolicy};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl, map,
    testutils::{Address as _, BytesN as _, Ledger as _, MockAuth, MockAuthInvoke, MuxedAddress as _},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{
        self, Hash as XdrHash, HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs, Limits,
        ScAddress, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry, SorobanAuthorizedFunction,
        SorobanAuthorizedInvocation, SorobanCredentials, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, Error, IntoVal, Map, MuxedAddress, String, Symbol, TryFromVal, Val, Vec,
};
use stellar_accounts::smart_account::{AuthDigestPreimage, AuthPayload, Signer, SmartAccountError, ContextRuleType};

const LIMIT: i128 = 100;
const MAX: i128 = 30;
const PERIOD_LEDGERS: u32 = 120;
const START_LEDGER: u32 = 1_000;
const BALANCE: i128 = 1_000;
const OWNER_RULE: u32 = 0;
/// Test-only agent key (fixed bytes, never used outside tests).
const AGENT_TEST_KEY: [u8; 32] = [42u8; 32];

/// MOCK ML-DSA verifier: valid iff `sig_data == hash`.
#[contract]
struct MockMlDsaVerifier;

#[contractimpl]
impl MockMlDsaVerifier {
    pub fn verify(_e: Env, hash: Bytes, _key_data: BytesN<32>, sig_data: Bytes) -> bool {
        sig_data == hash
    }
    pub fn canonicalize_key(_e: Env, key_data: BytesN<32>) -> Bytes {
        key_data.into()
    }
    pub fn batch_canonicalize_key(e: Env, key_data: Vec<BytesN<32>>) -> Vec<Bytes> {
        Vec::from_iter(&e, key_data.iter().map(Bytes::from))
    }
}

#[derive(Clone, Copy)]
enum Who {
    Owner,
    Agent,
}

/// Which policies the agent rule gets.
#[derive(Clone, Copy)]
struct Policies {
    spending: bool,
    allowlist: bool,
    max_payment: Option<i128>,
}

const ALL: Policies = Policies { spending: true, allowlist: true, max_payment: Some(MAX) };
const WITHOUT_MAX: Policies = Policies { spending: true, allowlist: true, max_payment: None };
const MAX_ONLY: Policies = Policies { spending: false, allowlist: false, max_payment: Some(MAX) };

struct Halyard {
    e: Env,
    account: Address,
    token: Address,
    other_token: Address,
    spending: Address,
    allowlist: Address,
    max: Address,
    owner: Signer,
    agent: Signer,
    agent_key: SigningKey,
    agent_rule: u32,
    a: Address,
    b: Address,
    c: Address,
    nonce: Cell<i64>,
}

fn setup(p: Policies) -> Halyard {
    let e = Env::default();
    e.ledger().set_sequence_number(START_LEDGER);

    let mldsa = e.register(MockMlDsaVerifier, ());
    let key_data = BytesN::<32>::random(&e);
    let account = e.register(HalyardAccount, (mldsa.clone(), key_data.clone()));
    let owner = Signer::External(mldsa, key_data.into());

    let ed25519 = e.register(Ed25519Verifier, ());
    let agent_key = SigningKey::from_bytes(&AGENT_TEST_KEY);
    let agent = Signer::External(ed25519, Bytes::from_array(&e, agent_key.verifying_key().as_bytes()));

    let issuer_admin = Address::generate(&e);
    let sac = e.register_stellar_asset_contract_v2(issuer_admin.clone());
    let token = sac.address();
    let other_token = e.register_stellar_asset_contract_v2(issuer_admin.clone()).address();
    mint(&e, &token, &issuer_admin, &account, BALANCE);
    mint(&e, &other_token, &issuer_admin, &account, BALANCE);

    // A is an account with a trustline; B and C are contracts (no trustline needed).
    let a = MuxedAddress::generate(&e).address();
    add_trustline(&e, &sac.asset(), &a);
    let b = Address::generate(&e);
    let c = Address::generate(&e);

    let spending = e.register(SpendingLimitPolicy, ());
    let allowlist = e.register(AllowlistPolicy, ());
    let max = e.register(MaxPaymentPolicy, ());

    let h = Halyard {
        e,
        account,
        token,
        other_token,
        spending,
        allowlist,
        max,
        owner,
        agent,
        agent_key,
        agent_rule: u32::MAX,
        a,
        b,
        c,
        nonce: Cell::new(1),
    };
    let agent_rule = add_agent_rule(&h, p).expect("owner adds the agent rule");
    Halyard { agent_rule, ..h }
}

fn mint(e: &Env, token: &Address, admin: &Address, to: &Address, amount: i128) {
    StellarAssetClient::new(e, token)
        .mock_auths(&[MockAuth {
            address: admin,
            invoke: &MockAuthInvoke {
                contract: token,
                fn_name: "mint",
                args: (to.clone(), amount).into_val(e),
                sub_invokes: &[],
            },
        }])
        .mint(to, &amount);
}

fn add_trustline(e: &Env, asset: &xdr::Asset, holder: &Address) {
    let ScAddress::Account(account_id) = ScAddress::from(holder) else { panic!("account address") };
    let account_key = Rc::new(xdr::LedgerKey::Account(xdr::LedgerKeyAccount { account_id: account_id.clone() }));
    let account_entry = Rc::new(xdr::LedgerEntry {
        data: xdr::LedgerEntryData::Account(xdr::AccountEntry {
            account_id: account_id.clone(),
            balance: 0,
            flags: 0,
            home_domain: Default::default(),
            inflation_dest: None,
            num_sub_entries: 1,
            seq_num: xdr::SequenceNumber(0),
            thresholds: xdr::Thresholds([1; 4]),
            signers: VecM::default(),
            ext: xdr::AccountEntryExt::V0,
        }),
        last_modified_ledger_seq: 0,
        ext: xdr::LedgerEntryExt::V0,
    });
    e.host().add_ledger_entry(&account_key, &account_entry, None).unwrap();
    let xdr::Asset::CreditAlphanum4(alpha4) = asset.clone() else { panic!("alphanum4 test asset") };
    let tl_asset = xdr::TrustLineAsset::CreditAlphanum4(alpha4);
    let tl_key = Rc::new(xdr::LedgerKey::Trustline(xdr::LedgerKeyTrustLine {
        account_id: account_id.clone(),
        asset: tl_asset.clone(),
    }));
    let tl_entry = Rc::new(xdr::LedgerEntry {
        data: xdr::LedgerEntryData::Trustline(xdr::TrustLineEntry {
            account_id,
            asset: tl_asset,
            balance: 0,
            limit: i64::MAX,
            flags: xdr::TrustLineFlags::AuthorizedFlag as u32,
            ext: xdr::TrustLineEntryExt::V0,
        }),
        last_modified_ledger_seq: 0,
        ext: xdr::LedgerEntryExt::V0,
    });
    e.host().add_ledger_entry(&tl_key, &tl_entry, None).unwrap();
}

// ------------------------------------------------------------- auth plumbing

type Outcome = Result<(), StdString>;

fn to_scval(e: &Env, v: &Val) -> ScVal {
    ScVal::try_from_val(e, v).unwrap()
}

fn sign(h: &Halyard, who: Who, key: &SigningKey, digest: &BytesN<32>) -> (Signer, Bytes) {
    match who {
        Who::Owner => (h.owner.clone(), Bytes::from(digest.clone())),
        Who::Agent => (h.agent.clone(), Bytes::from_array(&h.e, &key.sign(&digest.to_array()).to_bytes())),
    }
}

/// Signs `contract.fn_name(args)` as the smart account (one signer, one rule id) and invokes it.
fn call_as(h: &Halyard, who: Who, rule_id: u32, contract: &Address, fn_name: &str, args: Vec<Val>) -> Outcome {
    call_signed(h, who, &h.agent_key, rule_id, contract, fn_name, args)
}

fn call_signed(
    h: &Halyard,
    who: Who,
    key: &SigningKey,
    rule_id: u32,
    contract: &Address,
    fn_name: &str,
    args: Vec<Val>,
) -> Outcome {
    let e = &h.e;
    let invocation = SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: contract.into(),
            function_name: fn_name.try_into().unwrap(),
            args: std::vec::Vec::from_iter(args.iter().map(|v| to_scval(e, &v))).try_into().unwrap(),
        }),
        sub_invocations: VecM::default(),
    };
    let nonce = h.nonce.get();
    h.nonce.set(nonce + 1);
    let expiration = e.ledger().sequence() + 100;
    let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
        network_id: XdrHash(e.ledger().get().network_id),
        nonce,
        signature_expiration_ledger: expiration,
        invocation: invocation.clone(),
    });
    let payload_xdr = preimage.to_xdr(Limits::none()).unwrap();
    let signature_payload = e.crypto().sha256(&Bytes::from_slice(e, &payload_xdr)).to_bytes();
    let rule_ids = vec![e, rule_id];
    let digest =
        AuthDigestPreimage { account: h.account.clone(), signature_payload, context_rule_ids: rule_ids.clone() }
            .digest(e);
    let (signer, sig) = sign(h, who, key, &digest);
    let auth_payload = AuthPayload { signers: map![e, (signer, sig)], context_rule_ids: rule_ids };
    e.set_auths(&[SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&h.account).into(),
            nonce,
            signature_expiration_ledger: expiration,
            signature: to_scval(e, &auth_payload.into_val(e)),
        }),
        root_invocation: invocation,
    }]);
    match e.try_invoke_contract::<Val, Error>(contract, &Symbol::new(e, fn_name), args) {
        Ok(Ok(_)) => Ok(()),
        Ok(Err(err)) => Err(std::format!("{err:?}")),
        Err(Ok(err)) => Err(std::format!("{err:?}")),
        Err(Err(err)) => Err(std::format!("{err:?}")),
    }
}

/// The same authorization run straight through `__check_auth`: the error it fails with, or None.
/// A passing check keeps its state changes (a recorded spend).
fn reason(h: &Halyard, contract: &Address, fn_name: &str, args: Vec<Val>) -> Option<Error> {
    let e = &h.e;
    let signature_payload = BytesN::<32>::random(e);
    let rule_ids = vec![e, h.agent_rule];
    let digest = AuthDigestPreimage {
        account: h.account.clone(),
        signature_payload: signature_payload.clone(),
        context_rule_ids: rule_ids.clone(),
    }
    .digest(e);
    let (signer, sig) = sign(h, Who::Agent, &h.agent_key, &digest);
    let payload: Val = AuthPayload { signers: map![e, (signer, sig)], context_rule_ids: rule_ids }.into_val(e);
    let context = Context::Contract(ContractContext { contract: contract.clone(), fn_name: Symbol::new(e, fn_name), args });
    match e.try_invoke_contract_check_auth::<Error>(&h.account, &signature_payload, payload, &vec![e, context]) {
        Ok(()) => None,
        Err(Ok(err)) => Some(err),
        Err(Err(err)) => panic!("unexpected invoke error {err:?}"),
    }
}

fn code(err: u32) -> Option<Error> {
    Some(Error::from_contract_error(err))
}
fn any_of(got: Option<Error>, codes: &[u32]) -> bool {
    codes.iter().any(|c| got == code(*c))
}

const OVER_MAX: u32 = MaxPaymentError::MaxPaymentExceeded as u32;
const MAX_BAD_AMOUNT: u32 = MaxPaymentError::InvalidAmount as u32;
const MAX_WRONG_FUNCTION: u32 = MaxPaymentError::WrongFunction as u32;
const MAX_NOT_INSTALLED: u32 = MaxPaymentError::NotInstalled as u32;
const LIMIT_EXCEEDED: u32 = SpendingLimitError::SpendingLimitExceeded as u32;
const LIMIT_NOT_ALLOWED: u32 = SpendingLimitError::NotAllowed as u32;
const LIMIT_NEGATIVE: u32 = SpendingLimitError::LessThanZero as u32;
const NOT_LISTED: u32 = AllowlistError::RecipientNotAllowed as u32;
const LIST_BAD_AMOUNT: u32 = AllowlistError::InvalidAmount as u32;
const LIST_WRONG_FUNCTION: u32 = AllowlistError::WrongFunction as u32;
const UNVALIDATED: u32 = SmartAccountError::UnvalidatedContext as u32;
const RULE_NOT_FOUND: u32 = SmartAccountError::ContextRuleNotFound as u32;

fn transfer_args<T: IntoVal<Env, Val>>(h: &Halyard, to: T, amount: i128) -> Vec<Val> {
    (h.account.clone(), to, amount).into_val(&h.e)
}

fn transfer_reason<T: IntoVal<Env, Val>>(h: &Halyard, to: T, amount: i128) -> Option<Error> {
    reason(h, &h.token, "transfer", transfer_args(h, to, amount))
}

fn agent_transfer<T: IntoVal<Env, Val>>(h: &Halyard, to: T, amount: i128) -> Outcome {
    let args = transfer_args(h, to, amount);
    call_as(h, Who::Agent, h.agent_rule, &h.token, "transfer", args)
}

fn owner(h: &Halyard, contract: &Address, fn_name: &str, args: Vec<Val>) -> Outcome {
    call_as(h, Who::Owner, OWNER_RULE, contract, fn_name, args)
}

/// The owner creates the agent rule: CallContract(token), Ed25519 agent signer, chosen policies.
fn add_agent_rule(h: &Halyard, p: Policies) -> Result<u32, StdString> {
    let e = &h.e;
    let mut policies: Map<Address, Val> = Map::new(e);
    if p.spending {
        policies.set(
            h.spending.clone(),
            SpendingLimitAccountParams { spending_limit: LIMIT, period_ledgers: PERIOD_LEDGERS }.into_val(e),
        );
    }
    if p.allowlist {
        policies.set(
            h.allowlist.clone(),
            AllowlistParams { token: h.token.clone(), recipients: vec![e, h.a.clone(), h.b.clone()] }.into_val(e),
        );
    }
    if let Some(max_payment) = p.max_payment {
        policies.set(h.max.clone(), MaxPaymentParams { max_payment }.into_val(e));
    }
    let args: Vec<Val> = (
        ContextRuleType::CallContract(h.token.clone()),
        String::from_str(e, "agent"),
        Option::<u32>::None,
        vec![e, h.agent.clone()],
        policies,
    )
        .into_val(e);
    let before = rules_count(h);
    owner(h, &h.account, "add_context_rule", args)?;
    assert_eq!(rules_count(h), before + 1);
    Ok(before)
}

fn rules_count(h: &Halyard) -> u32 {
    h.e.invoke_contract(&h.account, &Symbol::new(&h.e, "get_context_rules_count"), Vec::new(&h.e))
}

fn balance(h: &Halyard, who: &Address) -> i128 {
    TokenClient::new(&h.e, &h.token).balance(who)
}

fn max_client(h: &Halyard) -> MaxPaymentPolicyClient<'_> {
    MaxPaymentPolicyClient::new(&h.e, &h.max)
}

#[track_caller]
fn assert_rejected(h: &Halyard, outcome: Outcome, before: i128) {
    assert!(outcome.is_err(), "expected rejection, got Ok");
    assert_eq!(balance(h, &h.account), before, "balance moved on a rejected call");
}

// ----------------------------------------------------------------- scenarios

#[test]
fn rule_has_three_policies_and_the_cap_is_stored() {
    let h = setup(ALL);
    let r: stellar_accounts::smart_account::ContextRule =
        h.e.invoke_contract(&h.account, &Symbol::new(&h.e, "get_context_rule"), (h.agent_rule,).into_val(&h.e));
    assert_eq!(r.policies.len(), 3);
    assert!(r.policies.contains(&h.max));
    assert_eq!(max_client(&h).get_max_payment(&h.agent_rule, &h.account), MAX);
    // Same TTL policy as the allowlist.
    assert_eq!(MAX_PAYMENT_EXTEND_AMOUNT, ALLOWLIST_EXTEND_AMOUNT);
}

/// Below the cap ✅ and exactly the cap ✅.
#[test]
fn below_and_exactly_the_cap_pass() {
    let probe = setup(ALL);
    assert_eq!(transfer_reason(&probe, probe.a.clone(), MAX), None);

    let h = setup(ALL);
    agent_transfer(&h, h.a.clone(), 20).expect("A 20 (below the cap)");
    agent_transfer(&h, h.b.clone(), MAX).expect("B 30 (exactly the cap)");
    assert_eq!(balance(&h, &h.a), 20);
    assert_eq!(balance(&h, &h.b), MAX);
    assert_eq!(balance(&h, &h.account), BALANCE - 20 - MAX);
}

/// One unit (one stroop for XLM) over the cap ❌, by the max-payment policy alone.
#[test]
fn one_unit_over_the_cap_is_rejected() {
    let h = setup(ALL);
    let before = balance(&h, &h.account);
    // A is listed and 31 fits the 100 budget: only the cap can refuse it.
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), MAX + 1), before);
    assert_eq!(transfer_reason(&h, h.a.clone(), MAX + 1), code(OVER_MAX));
    assert_eq!(balance(&h, &h.a), 0);
    // The budget was not touched: the cap is still spendable.
    agent_transfer(&h, h.a.clone(), MAX).expect("A 30 after the refused 31");
}

/// 0 and negative amounts ❌.
#[test]
fn zero_and_negative_amounts_are_rejected() {
    let h = setup(ALL);
    let before = balance(&h, &h.account);
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), 0), before);
    // OZ's spending limit lets 0 through; the allowlist and the cap both refuse it.
    assert!(any_of(transfer_reason(&h, h.a.clone(), 0), &[LIST_BAD_AMOUNT, MAX_BAD_AMOUNT]));
    // A negative amount is refused by the SAC before any auth check...
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), -1), before);
    // ...and by __check_auth (spending limit, allowlist or cap, whichever runs first).
    for bad in [-1, i128::MIN] {
        assert!(any_of(transfer_reason(&h, h.a.clone(), bad), &[LIMIT_NEGATIVE, LIST_BAD_AMOUNT, MAX_BAD_AMOUNT]));
    }

    // With the cap as the rule's only policy, the cap itself refuses them.
    let m = setup(MAX_ONLY);
    for bad in [0, -1, i128::MIN] {
        assert_eq!(transfer_reason(&m, m.a.clone(), bad), code(MAX_BAD_AMOUNT), "{bad}");
    }
}

/// i128 edges: i128::MAX ❌; a cap of i128::MAX admits it (cap-only rule).
#[test]
fn i128_edges() {
    let h = setup(ALL);
    let all = balance(&h, &h.account);
    assert!(any_of(transfer_reason(&h, h.a.clone(), i128::MAX), &[OVER_MAX, LIMIT_EXCEEDED]));
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), i128::MAX), all);

    let m = setup(MAX_ONLY);
    assert_eq!(transfer_reason(&m, m.a.clone(), i128::MAX), code(OVER_MAX));
    assert_eq!(transfer_reason(&m, m.a.clone(), MAX + 1), code(OVER_MAX));
    assert_eq!(transfer_reason(&m, m.a.clone(), MAX), None);

    let huge = Policies { max_payment: Some(i128::MAX), ..MAX_ONLY };
    let m = setup(huge);
    assert_eq!(transfer_reason(&m, m.a.clone(), i128::MAX), None);
    // The SAC itself then refuses a transfer larger than the balance.
    assert!(agent_transfer(&m, m.a.clone(), i128::MAX).is_err());

    // A cap of 0 or below cannot be installed: add_context_rule fails as a whole.
    for bad in [0, -1, i128::MIN] {
        let m = setup(MAX_ONLY);
        assert!(add_agent_rule(&m, Policies { max_payment: Some(bad), ..MAX_ONLY }).is_err(), "{bad}");
        assert_eq!(rules_count(&m), 2);
    }
}

/// approve / burn ❌, and a transfer on another token ❌ (OZ rule matching).
#[test]
fn functions_other_than_transfer_are_rejected() {
    let h = setup(ALL);
    let e = &h.e;
    let before = balance(&h, &h.account);
    let approve: Vec<Val> = (h.account.clone(), h.a.clone(), 10_i128, START_LEDGER + 500).into_val(e);
    assert_rejected(&h, call_as(&h, Who::Agent, h.agent_rule, &h.token, "approve", approve.clone()), before);
    assert!(any_of(reason(&h, &h.token, "approve", approve), &[LIMIT_NOT_ALLOWED, LIST_WRONG_FUNCTION, MAX_WRONG_FUNCTION]));
    let burn: Vec<Val> = (h.account.clone(), 10_i128).into_val(e);
    assert_rejected(&h, call_as(&h, Who::Agent, h.agent_rule, &h.token, "burn", burn.clone()), before);
    assert!(any_of(reason(&h, &h.token, "burn", burn), &[LIMIT_NOT_ALLOWED, LIST_WRONG_FUNCTION, MAX_WRONG_FUNCTION]));

    // The cap-only rule: the cap policy refuses them itself.
    let m = setup(MAX_ONLY);
    let approve: Vec<Val> = (m.account.clone(), m.a.clone(), 10_i128, START_LEDGER + 500).into_val(&m.e);
    assert_eq!(reason(&m, &m.token, "approve", approve), code(MAX_WRONG_FUNCTION));
    let burn: Vec<Val> = (m.account.clone(), 10_i128).into_val(&m.e);
    assert_eq!(reason(&m, &m.token, "burn", burn), code(MAX_WRONG_FUNCTION));

    let other = transfer_args(&h, h.a.clone(), 5);
    assert!(call_as(&h, Who::Agent, h.agent_rule, &h.other_token, "transfer", other.clone()).is_err());
    assert_eq!(reason(&h, &h.other_token, "transfer", other), code(UNVALIDATED));
}

/// An unlisted recipient is still ❌ (allowlist), even below the cap.
#[test]
fn unlisted_recipient_is_still_rejected() {
    let h = setup(ALL);
    let before = balance(&h, &h.account);
    assert_rejected(&h, agent_transfer(&h, h.c.clone(), 5), before);
    assert_eq!(transfer_reason(&h, h.c.clone(), 5), code(NOT_LISTED));
    // Muxed variant of a listed recipient: still refused.
    let m_variant = MuxedAddress::new(h.a.clone(), 9);
    assert_rejected(&h, agent_transfer(&h, m_variant, 5), before);
}

/// The window limit is still ❌ (spending limit), even when every payment is within the cap.
#[test]
fn period_limit_is_still_enforced() {
    let h = setup(ALL);
    for _ in 0..3 {
        agent_transfer(&h, h.a.clone(), MAX).expect("30 within the cap");
    }
    let before = balance(&h, &h.account);
    // 90 spent of 100: 20 is within the cap but over the budget.
    assert_rejected(&h, agent_transfer(&h, h.b.clone(), 20), before);
    assert_eq!(transfer_reason(&h, h.b.clone(), 20), code(LIMIT_EXCEEDED));
    agent_transfer(&h, h.b.clone(), 10).expect("the last 10 of the budget");
    // After the window, the cap still applies to each payment.
    h.e.ledger().set_sequence_number(START_LEDGER + PERIOD_LEDGERS);
    assert_eq!(transfer_reason(&h, h.a.clone(), MAX + 1), code(OVER_MAX));
    agent_transfer(&h, h.a.clone(), MAX).expect("new window");
}

/// Without the max-payment policy, the rule works as before: a payment above 30 passes.
#[test]
fn without_the_policy_the_old_behaviour_is_unchanged() {
    let h = setup(WITHOUT_MAX);
    agent_transfer(&h, h.a.clone(), 60).expect("60: no cap, within the 100 budget");
    let before = balance(&h, &h.account);
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), 41), before);
    assert_eq!(transfer_reason(&h, h.a.clone(), 41), code(LIMIT_EXCEEDED));
    assert_rejected(&h, agent_transfer(&h, h.c.clone(), 1), before);
    assert_eq!(transfer_reason(&h, h.c.clone(), 1), code(NOT_LISTED));
    // Nothing was stored in the max-payment policy for this rule.
    assert_eq!(
        max_client(&h).try_get_max_payment(&h.agent_rule, &h.account).err().unwrap().unwrap(),
        Error::from_contract_error(MAX_NOT_INSTALLED)
    );
}

/// A stolen agent key cannot drain the vault: the whole balance ❌, and only ≤ cap payments to listed recipients.
#[test]
fn stolen_agent_key_is_capped() {
    let h = setup(ALL);
    let all = balance(&h, &h.account);
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), all), all);
    assert!(any_of(transfer_reason(&h, h.a.clone(), all), &[OVER_MAX, LIMIT_EXCEEDED]));
    // A wrong key fails in the real Ed25519 verifier.
    let wrong = SigningKey::from_bytes(&[7u8; 32]);
    let args = transfer_args(&h, h.a.clone(), 5);
    assert_rejected(&h, call_signed(&h, Who::Agent, &wrong, h.agent_rule, &h.token, "transfer", args), all);
}

/// The owner revokes the agent: the max-payment entry is removed with the rule, and the agent ❌.
#[test]
fn revoking_the_rule_uninstalls_the_cap() {
    let h = setup(ALL);
    agent_transfer(&h, h.a.clone(), 5).expect("before revocation");
    owner(&h, &h.account, "remove_context_rule", (h.agent_rule,).into_val(&h.e)).expect("owner revokes");
    assert_eq!(
        max_client(&h).try_get_max_payment(&h.agent_rule, &h.account).err().unwrap().unwrap(),
        Error::from_contract_error(MAX_NOT_INSTALLED)
    );
    let before = balance(&h, &h.account);
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), 5), before);
    assert_eq!(transfer_reason(&h, h.a.clone(), 5), code(RULE_NOT_FOUND));
    // A new rule gets the next id (ids are never reused) and fresh storage.
    add_agent_rule(&h, Policies { max_payment: Some(7), ..ALL }).unwrap();
    let new_rule = h.agent_rule + 1;
    assert_eq!(max_client(&h).get_max_payment(&new_rule, &h.account), 7);
    assert!(max_client(&h).try_get_max_payment(&h.agent_rule, &h.account).is_err());
}

/// The owner rule (no policies) is not capped: owner withdrawals of any size pass.
#[test]
fn the_owner_is_not_capped() {
    let h = setup(ALL);
    owner(&h, &h.token, "transfer", transfer_args(&h, h.c.clone(), 600)).expect("owner withdrawal");
    assert_eq!(balance(&h, &h.c), 600);
}
