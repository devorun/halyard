//! Halyard day-2 scenarios: an Ed25519 agent spending through the account
//! within a spending limit and a recipient allowlist, and an ML-DSA owner.
//!
//! **No auth mocking on the account.** Every call that needs the smart
//! account's authorization carries a hand-built `SorobanAuthorizationEntry`
//! (`env.set_auths`), so the host runs the account's real `__check_auth` →
//! OpenZeppelin `do_check_auth` → verifier → policies. `mock_all_auths` is not
//! used anywhere in this file.
//!
//! - **Agent signatures are real Ed25519** signatures over OpenZeppelin's
//!   0.8.0 auth digest, checked by the real Ed25519 verifier contract.
//! - **Owner signatures use a MOCK ML-DSA verifier**: the soroban-sdk 28 test
//!   host has no ML-DSA host functions. The mock accepts a signature only if
//!   it equals the digest it is asked to verify, so the owner path still goes
//!   through `__check_auth` with the right digest, rule and signer, but no
//!   ML-DSA cryptography runs here. Real ML-DSA verification is covered by the
//!   verifier's own tests and the day-1 testnet spike.
//! - **The token is a test Stellar Asset Contract** for an issued asset
//!   (`register_stellar_asset_contract_v2`), not the native XLM SAC, which the
//!   test host cannot register. The SAC code path (`transfer`, `approve`,
//!   `burn`) is the same. Minting to the account in setup mocks only the
//!   issuer's `mint` authorization.
//!
//! A rejected transaction only surfaces the host's generic
//! `Error(Context, InvalidAction)`. To show *why* each call is rejected, every
//! negative scenario also runs the same authorization directly through the
//! account's `__check_auth` (`try_invoke_contract_check_auth`, same signer,
//! same rule id, same context) and asserts the exact contract error: spending
//! limit, allowlist or OpenZeppelin rule matching.
extern crate std;

use std::{cell::Cell, rc::Rc, string::String as StdString};

use ed25519_dalek::{Signer as _, SigningKey};
use halyard_account::HalyardAccount;
use halyard_allowlist_policy::{AllowlistParams, AllowlistPolicy, AllowlistPolicyClient};
use halyard_ed25519_verifier::Ed25519Verifier;
use halyard_spending_limit_policy::{
    SpendingLimitAccountParams, SpendingLimitPolicy, SpendingLimitPolicyClient,
};
use soroban_sdk::{
    contract, contractimpl, map,
    testutils::{Address as _, BytesN as _, Ledger as _, MockAuth, MockAuthInvoke, MuxedAddress as _},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{
        self, Hash as XdrHash, HashIdPreimage, HashIdPreimageSorobanAuthorization,
        InvokeContractArgs, Limits, ScAddress, ScVal, SorobanAddressCredentials,
        SorobanAuthorizationEntry, SorobanAuthorizedFunction, SorobanAuthorizedInvocation,
        SorobanCredentials, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, Error, IntoVal, Map, MuxedAddress, String, Symbol, TryFromVal,
    Val, Vec,
};
use halyard_allowlist_policy::AllowlistError;
use halyard_spending_limit_policy::SpendingLimitError;
use soroban_sdk::auth::{Context, ContractContext};
use stellar_accounts::smart_account::{
    AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType, Signer, SmartAccountError,
};

// ------------------------------------------------------------------ fixtures

const LIMIT: i128 = 50;
/// About 10 minutes on testnet (5 s ledgers, see docs/SPIKE.md section 8).
const PERIOD_LEDGERS: u32 = 120;
const START_LEDGER: u32 = 1_000;
const BALANCE: i128 = 1_000;
const OWNER_RULE: u32 = 0;
/// Test-only agent key (fixed bytes, never used outside tests).
const AGENT_TEST_KEY: [u8; 32] = [42u8; 32];

/// MOCK ML-DSA verifier: valid iff `sig_data == hash`. See the module docs.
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

struct Halyard {
    e: Env,
    account: Address,
    token: Address,
    other_token: Address,
    spending: Address,
    allowlist: Address,
    owner: Signer,
    agent: Signer,
    agent_key: SigningKey,
    agent_rule: u32,
    /// Allowlisted account (G...) recipient.
    a: Address,
    /// Allowlisted contract (C...) recipient.
    b: Address,
    /// Not allowlisted.
    c: Address,
    nonce: Cell<i64>,
}

fn setup() -> Halyard {
    let e = Env::default();
    e.ledger().set_sequence_number(START_LEDGER);

    // Owner: external signer on the (mock) ML-DSA verifier.
    let mldsa = e.register(MockMlDsaVerifier, ());
    let key_data = BytesN::<32>::random(&e);
    let account = e.register(HalyardAccount, (mldsa.clone(), key_data.clone()));
    let owner = Signer::External(mldsa, key_data.into());

    // Agent: external signer on the real Ed25519 verifier.
    let ed25519 = e.register(Ed25519Verifier, ());
    let agent_key = SigningKey::from_bytes(&AGENT_TEST_KEY);
    let agent = Signer::External(ed25519, Bytes::from_array(&e, agent_key.verifying_key().as_bytes()));

    // Tokens.
    let issuer_admin = Address::generate(&e);
    let sac = e.register_stellar_asset_contract_v2(issuer_admin.clone());
    let token = sac.address();
    let other_token = e.register_stellar_asset_contract_v2(issuer_admin.clone()).address();
    mint(&e, &token, &issuer_admin, &account, BALANCE);
    mint(&e, &other_token, &issuer_admin, &account, BALANCE);

    // Recipients: A is an account with a trustline, B and C are contracts.
    let a = MuxedAddress::generate(&e).address();
    add_trustline(&e, &sac.asset(), &a);
    let b = Address::generate(&e);
    let c = Address::generate(&e);

    let spending = e.register(SpendingLimitPolicy, ());
    let allowlist = e.register(AllowlistPolicy, ());

    let h = Halyard {
        e,
        account,
        token,
        other_token,
        spending,
        allowlist,
        owner,
        agent,
        agent_key,
        agent_rule: u32::MAX,
        a,
        b,
        c,
        nonce: Cell::new(1),
    };
    let agent_rule = add_agent_rule(&h).expect("owner adds the agent rule");
    Halyard { agent_rule, ..h }
}

fn mint(e: &Env, token: &Address, admin: &Address, to: &Address, amount: i128) {
    // Setup only: mock the issuer admin's `mint` authorization, nothing else.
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

/// Creates the account entry and an authorized trustline for `holder`, so the
/// SAC can credit a G-account recipient in the test host.
fn add_trustline(e: &Env, asset: &xdr::Asset, holder: &Address) {
    let ScAddress::Account(account_id) = ScAddress::try_from(holder).unwrap() else {
        panic!("holder must be an account address")
    };
    let account_key = Rc::new(xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
        account_id: account_id.clone(),
    }));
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

/// Outcome of one invocation: `Err` carries the host error, printed.
type Outcome = Result<(), StdString>;

fn to_scval(e: &Env, v: &Val) -> ScVal {
    ScVal::try_from_val(e, v).unwrap()
}

/// Signs `contract.fn_name(args)` as the smart account with one signer and
/// one context rule id, installs that single auth entry and invokes the call.
fn call_as(h: &Halyard, who: Who, rule_id: u32, contract: &Address, fn_name: &str, args: Vec<Val>) -> Outcome {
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
    let digest = AuthDigestPreimage {
        account: h.account.clone(),
        signature_payload,
        context_rule_ids: rule_ids.clone(),
    }
    .digest(e);

    let (signer, sig) = match who {
        // MOCK ML-DSA: the mock verifier accepts the digest itself.
        Who::Owner => (h.owner.clone(), Bytes::from(digest)),
        // Real Ed25519 signature over the digest.
        Who::Agent => (
            h.agent.clone(),
            Bytes::from_array(e, &h.agent_key.sign(&digest.to_array()).to_bytes()),
        ),
    };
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

/// Runs the same authorization as `call_as` directly through the account's
/// `__check_auth` and returns the error it fails with (`None` if it passes).
/// A passing check keeps its state changes (for example a recorded spend).
fn reason(h: &Halyard, who: Who, rule_id: u32, contract: &Address, fn_name: &str, args: Vec<Val>) -> Option<Error> {
    let e = &h.e;
    let signature_payload = BytesN::<32>::random(e);
    let rule_ids = vec![e, rule_id];
    let digest = AuthDigestPreimage {
        account: h.account.clone(),
        signature_payload: signature_payload.clone(),
        context_rule_ids: rule_ids.clone(),
    }
    .digest(e);
    let (signer, sig) = match who {
        Who::Owner => (h.owner.clone(), Bytes::from(digest)),
        Who::Agent => (
            h.agent.clone(),
            Bytes::from_array(e, &h.agent_key.sign(&digest.to_array()).to_bytes()),
        ),
    };
    let payload: Val = AuthPayload { signers: map![e, (signer, sig)], context_rule_ids: rule_ids }.into_val(e);
    let context = Context::Contract(ContractContext {
        contract: contract.clone(),
        fn_name: Symbol::new(e, fn_name),
        args,
    });
    match e.try_invoke_contract_check_auth::<Error>(&h.account, &signature_payload, payload, &vec![e, context]) {
        Ok(()) => None,
        Err(Ok(err)) => Some(err),
        Err(Err(err)) => panic!("unexpected invoke error {err:?}"),
    }
}

fn code(err: u32) -> Option<Error> {
    Some(Error::from_contract_error(err))
}
const LIMIT_EXCEEDED: u32 = SpendingLimitError::SpendingLimitExceeded as u32;
const LIMIT_NOT_ALLOWED: u32 = SpendingLimitError::NotAllowed as u32;
const NOT_LISTED: u32 = AllowlistError::RecipientNotAllowed as u32;
const WRONG_FUNCTION: u32 = AllowlistError::WrongFunction as u32;
const MUXED: u32 = AllowlistError::MuxedOrInvalidRecipient as u32;
const BAD_AMOUNT: u32 = AllowlistError::InvalidAmount as u32;
const UNVALIDATED: u32 = SmartAccountError::UnvalidatedContext as u32;
const RULE_NOT_FOUND: u32 = SmartAccountError::ContextRuleNotFound as u32;

/// Why an agent `transfer` of `amount` to `to` is rejected.
fn transfer_reason<T: IntoVal<Env, Val>>(h: &Halyard, to: T, amount: i128) -> Option<Error> {
    let args = (h.account.clone(), to, amount).into_val(&h.e);
    reason(h, Who::Agent, h.agent_rule, &h.token, "transfer", args)
}

/// The agent signs a SAC call on its own rule.
fn agent(h: &Halyard, contract: &Address, fn_name: &str, args: Vec<Val>) -> Outcome {
    call_as(h, Who::Agent, h.agent_rule, contract, fn_name, args)
}

fn agent_transfer<T: IntoVal<Env, Val>>(h: &Halyard, to: T, amount: i128) -> Outcome {
    let args = (h.account.clone(), to, amount).into_val(&h.e);
    agent(h, &h.token, "transfer", args)
}

/// The owner signs a call on the owner rule (id 0).
fn owner(h: &Halyard, contract: &Address, fn_name: &str, args: Vec<Val>) -> Outcome {
    call_as(h, Who::Owner, OWNER_RULE, contract, fn_name, args)
}

/// The owner creates the agent rule: CallContract(token), Ed25519 agent
/// signer, spending limit (50 per 120 ledgers) and allowlist {A, B}.
fn add_agent_rule(h: &Halyard) -> Result<u32, StdString> {
    let e = &h.e;
    let mut policies: Map<Address, Val> = Map::new(e);
    policies.set(
        h.spending.clone(),
        SpendingLimitAccountParams { spending_limit: LIMIT, period_ledgers: PERIOD_LEDGERS }.into_val(e),
    );
    policies.set(
        h.allowlist.clone(),
        AllowlistParams { token: h.token.clone(), recipients: vec![e, h.a.clone(), h.b.clone()] }.into_val(e),
    );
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
    // Rule ids are sequential; the owner rule is 0.
    Ok(before)
}

fn rules_count(h: &Halyard) -> u32 {
    h.e.invoke_contract(&h.account, &Symbol::new(&h.e, "get_context_rules_count"), Vec::new(&h.e))
}

fn rule(h: &Halyard, id: u32) -> Result<ContextRule, StdString> {
    let args: Vec<Val> = (id,).into_val(&h.e);
    match h.e.try_invoke_contract::<ContextRule, Error>(&h.account, &Symbol::new(&h.e, "get_context_rule"), args) {
        Ok(Ok(r)) => Ok(r),
        other => Err(std::format!("{other:?}")),
    }
}

fn balance(h: &Halyard, who: &Address) -> i128 {
    TokenClient::new(&h.e, &h.token).balance(who)
}

fn spent(h: &Halyard) -> i128 {
    SpendingLimitPolicyClient::new(&h.e, &h.spending)
        .get_spending_limit_data(&h.agent_rule, &h.account)
        .cached_total_spent
}

/// Asserts a call was rejected and the account's balance did not move.
#[track_caller]
fn assert_rejected(h: &Halyard, outcome: Outcome, before: i128) {
    assert!(outcome.is_err(), "expected rejection, got Ok");
    assert_eq!(balance(h, &h.account), before, "balance moved on a rejected call");
}

/// Agent pays A 20 and B 25 (scenario 1).
fn spend_45(h: &Halyard) {
    agent_transfer(h, h.a.clone(), 20).expect("A 20");
    agent_transfer(h, h.b.clone(), 25).expect("B 25");
}

// ----------------------------------------------------------------- scenarios

#[test]
fn setup_creates_owner_and_agent_rules() {
    let h = setup();
    let owner_rule = rule(&h, OWNER_RULE).unwrap();
    assert_eq!(owner_rule.context_type, ContextRuleType::Default);
    assert_eq!(owner_rule.signers, vec![&h.e, h.owner.clone()]);
    assert_eq!(owner_rule.policies.len(), 0);

    let agent_rule = rule(&h, h.agent_rule).unwrap();
    assert_eq!(agent_rule.context_type, ContextRuleType::CallContract(h.token.clone()));
    assert_eq!(agent_rule.signers, vec![&h.e, h.agent.clone()]);
    assert_eq!(agent_rule.policies.len(), 2);
    assert!(agent_rule.policies.contains(&h.spending) && agent_rule.policies.contains(&h.allowlist));
    let list = AllowlistPolicyClient::new(&h.e, &h.allowlist).get_allowlist(&h.agent_rule, &h.account);
    assert_eq!(list.recipients, vec![&h.e, h.a.clone(), h.b.clone()]);
}

/// 1. Agent pays A 20 ✅ and B 25 ✅.
#[test]
fn s01_agent_pays_listed_recipients_within_limit() {
    // The reason check passes for an allowed transfer, so it is not vacuous.
    // (A passing check records the spend, hence a separate environment.)
    let probe = setup();
    assert_eq!(transfer_reason(&probe, probe.a.clone(), 20), None);

    let h = setup();
    spend_45(&h);
    assert_eq!(balance(&h, &h.a), 20);
    assert_eq!(balance(&h, &h.b), 25);
    assert_eq!(balance(&h, &h.account), BALANCE - 45);
    assert_eq!(spent(&h), 45);
}

/// 2. After 45 spent, A 10 more ❌ (limit 50).
#[test]
fn s02_agent_over_limit_is_rejected() {
    let h = setup();
    spend_45(&h);
    let before = balance(&h, &h.account);
    // A is listed and 10 > 0, so only the spending limit can reject it.
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), 10), before);
    assert_eq!(transfer_reason(&h, h.a.clone(), 10), code(LIMIT_EXCEEDED));
    assert_eq!(spent(&h), 45);
    // The remaining 5 is still spendable.
    agent_transfer(&h, h.a.clone(), 5).expect("A 5 fits the limit");
    assert_eq!(spent(&h), 50);
}

/// 3. Agent pays unlisted C 5 ❌ (allowlist).
#[test]
fn s03_agent_to_unlisted_recipient_is_rejected() {
    let h = setup();
    let before = balance(&h, &h.account);
    // 5 is far below the limit, so only the allowlist can reject it.
    assert_rejected(&h, agent_transfer(&h, h.c.clone(), 5), before);
    assert_eq!(transfer_reason(&h, h.c.clone(), 5), code(NOT_LISTED));
    assert_eq!(balance(&h, &h.c), 0);
    assert_eq!(spent(&h), 0);
}

/// 4. Stolen agent key: whole balance to A ❌ (limit), to the attacker ❌ (list).
#[test]
fn s04_stolen_agent_key_cannot_drain() {
    let h = setup();
    let attacker = Address::generate(&h.e);
    let all = balance(&h, &h.account);
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), all), all);
    assert_eq!(transfer_reason(&h, h.a.clone(), all), code(LIMIT_EXCEEDED));
    // Over the limit AND unlisted: both policies reject; whichever runs first
    // reports (policy order follows the rule's policy addresses).
    assert_rejected(&h, agent_transfer(&h, attacker.clone(), all), all);
    let both = transfer_reason(&h, attacker.clone(), all);
    assert!(both == code(LIMIT_EXCEEDED) || both == code(NOT_LISTED), "{both:?}");
    // A small amount to the attacker fails on the list alone.
    assert_rejected(&h, agent_transfer(&h, attacker.clone(), 1), all);
    assert_eq!(transfer_reason(&h, attacker.clone(), 1), code(NOT_LISTED));
    assert_eq!(balance(&h, &attacker), 0);
}

/// 5. Agent: approve ❌ and burn ❌ on the SAC; transfer on another token ❌.
#[test]
fn s05_agent_cannot_approve_burn_or_use_another_token() {
    let h = setup();
    let e = &h.e;
    let before = balance(&h, &h.account);

    // Both policies reject non-transfer calls (spending limit: NotAllowed,
    // allowlist: WrongFunction); whichever runs first reports.
    let not_transfer = |r: Option<Error>| r == code(LIMIT_NOT_ALLOWED) || r == code(WRONG_FUNCTION);

    let approve: Vec<Val> = (h.account.clone(), h.a.clone(), 10_i128, START_LEDGER + 500).into_val(e);
    assert_rejected(&h, agent(&h, &h.token, "approve", approve.clone()), before);
    assert!(not_transfer(reason(&h, Who::Agent, h.agent_rule, &h.token, "approve", approve)));
    assert_eq!(TokenClient::new(e, &h.token).allowance(&h.account, &h.a), 0);

    let burn: Vec<Val> = (h.account.clone(), 10_i128).into_val(e);
    assert_rejected(&h, agent(&h, &h.token, "burn", burn.clone()), before);
    assert!(not_transfer(reason(&h, Who::Agent, h.agent_rule, &h.token, "burn", burn)));

    let other: Vec<Val> = (h.account.clone(), h.a.clone(), 10_i128).into_val(e);
    let other_before = TokenClient::new(e, &h.other_token).balance(&h.account);
    assert!(agent(&h, &h.other_token, "transfer", other.clone()).is_err());
    // The agent rule is CallContract(token): OZ rule matching rejects it.
    assert_eq!(reason(&h, Who::Agent, h.agent_rule, &h.other_token, "transfer", other), code(UNVALIDATED));
    assert_eq!(TokenClient::new(e, &h.other_token).balance(&h.account), other_before);
}

/// 6. The agent signature alone cannot do owner operations, whichever rule id
///    it claims: add_context_rule, add_signer, remove_context_rule,
///    add_policy, remove_policy ❌.
#[test]
fn s06_agent_cannot_manage_the_account() {
    let h = setup();
    let e = &h.e;
    let rogue = Signer::External(h.agent.clone().verifier(), Bytes::from_array(e, &[1u8; 32]));
    let rogue_policy = e.register(SpendingLimitPolicy, ());

    let ops: std::vec::Vec<(&str, Vec<Val>)> = std::vec![
        (
            "add_context_rule",
            (ContextRuleType::Default, String::from_str(e, "takeover"), Option::<u32>::None, vec![e, h.agent.clone()], Map::<Address, Val>::new(e)).into_val(e),
        ),
        ("add_signer", (OWNER_RULE, h.agent.clone()).into_val(e)),
        ("add_signer", (h.agent_rule, rogue).into_val(e)),
        ("remove_context_rule", (h.agent_rule,).into_val(e)),
        ("remove_context_rule", (OWNER_RULE,).into_val(e)),
        ("add_policy", (h.agent_rule, rogue_policy.clone(), SpendingLimitAccountParams { spending_limit: 1, period_ledgers: 1 }).into_val(e)),
        ("remove_policy", (h.agent_rule, 0_u32).into_val(e)),
        ("remove_policy", (h.agent_rule, 1_u32).into_val(e)),
        ("update_context_rule_valid_until", (h.agent_rule, Option::<u32>::None).into_val(e)),
    ];

    let owner_rule = rule(&h, OWNER_RULE).unwrap();
    let agent_rule = rule(&h, h.agent_rule).unwrap();
    for (fn_name, args) in ops {
        for claimed_rule in [h.agent_rule, OWNER_RULE] {
            let res = call_as(&h, Who::Agent, claimed_rule, &h.account, fn_name, args.clone());
            assert!(res.is_err(), "agent did {fn_name} claiming rule {claimed_rule}");
            // Agent rule: wrong context. Owner rule: the owner signer is missing.
            let why = reason(&h, Who::Agent, claimed_rule, &h.account, fn_name, args.clone());
            assert_eq!(why, code(UNVALIDATED), "{fn_name} / rule {claimed_rule}");
        }
    }
    assert_eq!(rules_count(&h), 2);
    assert_eq!(rule(&h, OWNER_RULE).unwrap(), owner_rule);
    assert_eq!(rule(&h, h.agent_rule).unwrap(), agent_rule);
}

/// 7. Muxed variants of listed recipients ❌.
///    - M: A (a listed G account) with a mux id.
///    - W: a muxed *contract* address. Only contracts have W variants and only
///      accounts have M variants, so W uses B, the listed contract recipient.
///      soroban-sdk 28 / its Protocol 28 host cannot represent W addresses at
///      all (`ScAddress` has no muxed-contract variant): converting a W strkey
///      fails before any call is made. The test shows that failure.
#[test]
fn s07_muxed_variants_of_listed_recipients_are_rejected() {
    let h = setup();
    let before = balance(&h, &h.account);

    let m_variant = MuxedAddress::new(h.a.clone(), 12_345);
    assert_eq!(m_variant.address(), h.a);
    assert_rejected(&h, agent_transfer(&h, m_variant.clone(), 5), before);
    assert_eq!(transfer_reason(&h, m_variant, 5), code(MUXED));
    assert_eq!(balance(&h, &h.a), 0);

    // The plain A still works.
    agent_transfer(&h, h.a.clone(), 5).expect("plain A");

    let ScAddress::Contract(xdr::ContractId(XdrHash(b_id))) = ScAddress::try_from(&h.b).unwrap() else {
        panic!("B is a contract")
    };
    let w_strkey = stellar_strkey::Strkey::MuxedContract(stellar_strkey::MuxedContract {
        contract_id: b_id,
        id: 12_345,
    })
    .to_string();
    assert!(w_strkey.starts_with('W'), "{w_strkey}");
    let e = h.e.clone();
    let w = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| MuxedAddress::from_str(&e, &w_strkey)));
    assert!(w.is_err(), "SDK 28 unexpectedly parsed a W address");
}

/// 8. amount = 0 ❌ (the allowlist requires amount > 0).
#[test]
fn s08_zero_amount_is_rejected() {
    let h = setup();
    let before = balance(&h, &h.account);
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), 0), before);
    // OZ's spending limit lets 0 through; the allowlist rejects it.
    assert_eq!(transfer_reason(&h, h.a.clone(), 0), code(BAD_AMOUNT));
    // A negative amount is refused by the SAC itself before any auth check.
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), -1), before);
    assert!(transfer_reason(&h, h.a.clone(), -1).is_some());
}

/// 9. Once the window has passed (ledger advanced), the agent can spend again ✅.
#[test]
fn s09_agent_can_spend_again_after_the_window() {
    let h = setup();
    spend_45(&h);
    let before = balance(&h, &h.account);
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), 10), before);

    // One ledger before the window ends: still over the limit.
    h.e.ledger().set_sequence_number(START_LEDGER + PERIOD_LEDGERS - 1);
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), 10), before);
    assert_eq!(transfer_reason(&h, h.a.clone(), 10), code(LIMIT_EXCEEDED));

    // Window passed: the 45 spent at START_LEDGER drop out.
    h.e.ledger().set_sequence_number(START_LEDGER + PERIOD_LEDGERS);
    agent_transfer(&h, h.a.clone(), 10).expect("new window");
    assert_eq!(spent(&h), 10);
    assert_eq!(balance(&h, &h.a), 30);
    // And the new window has its own limit.
    agent_transfer(&h, h.b.clone(), 40).expect("fills the new window");
    let before = balance(&h, &h.account);
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), 1), before);
    assert_eq!(transfer_reason(&h, h.a.clone(), 1), code(LIMIT_EXCEEDED));
}

/// 10. The owner removes the agent rule; the next agent transfer ❌.
#[test]
fn s10_owner_revokes_the_agent() {
    let h = setup();
    agent_transfer(&h, h.a.clone(), 5).expect("before revocation");

    let args: Vec<Val> = (h.agent_rule,).into_val(&h.e);
    owner(&h, &h.account, "remove_context_rule", args).expect("owner revokes");
    assert!(rule(&h, h.agent_rule).is_err());
    assert_eq!(rules_count(&h), 1);
    // Both policies were uninstalled with the rule.
    assert!(AllowlistPolicyClient::new(&h.e, &h.allowlist).try_get_allowlist(&h.agent_rule, &h.account).is_err());
    assert!(SpendingLimitPolicyClient::new(&h.e, &h.spending)
        .try_get_spending_limit_data(&h.agent_rule, &h.account)
        .is_err());

    let before = balance(&h, &h.account);
    assert_rejected(&h, agent_transfer(&h, h.a.clone(), 5), before);
    assert_eq!(transfer_reason(&h, h.a.clone(), 5), code(RULE_NOT_FOUND));
    // Claiming the owner rule does not help either.
    let args: Vec<Val> = (h.account.clone(), h.a.clone(), 5_i128).into_val(&h.e);
    assert_rejected(&h, call_as(&h, Who::Agent, OWNER_RULE, &h.token, "transfer", args.clone()), before);
    assert_eq!(reason(&h, Who::Agent, OWNER_RULE, &h.token, "transfer", args), code(UNVALIDATED));
}

// ------------------------------------------------------------- owner paths

/// The owner (MOCK ML-DSA) can withdraw any amount to anyone via rule 0.
#[test]
fn owner_can_withdraw_outside_the_agent_limits() {
    let h = setup();
    let args: Vec<Val> = (h.account.clone(), h.c.clone(), 600_i128).into_val(&h.e);
    owner(&h, &h.token, "transfer", args).expect("owner withdrawal");
    assert_eq!(balance(&h, &h.c), 600);
    // The agent's spending budget is untouched by owner transfers.
    assert_eq!(spent(&h), 0);
}

/// The agent key cannot use the owner rule to withdraw: it is not a signer of rule 0.
#[test]
fn agent_key_on_the_owner_rule_cannot_withdraw() {
    let h = setup();
    let args: Vec<Val> = (h.account.clone(), h.c.clone(), 1_i128).into_val(&h.e);
    let before = balance(&h, &h.account);
    assert_rejected(&h, call_as(&h, Who::Agent, OWNER_RULE, &h.token, "transfer", args.clone()), before);
    assert_eq!(reason(&h, Who::Agent, OWNER_RULE, &h.token, "transfer", args), code(UNVALIDATED));
}

/// A corrupted agent signature fails in the real Ed25519 verifier.
#[test]
fn corrupted_agent_signature_is_rejected() {
    let h = setup();
    let bad_key = SigningKey::from_bytes(&[7u8; 32]);
    let forged = Halyard { agent_key: bad_key, ..clone_for_forgery(&h) };
    let before = balance(&forged, &forged.account);
    assert_rejected(&forged, agent_transfer(&forged, forged.a.clone(), 5), before);
}

fn clone_for_forgery(h: &Halyard) -> Halyard {
    Halyard {
        e: h.e.clone(),
        account: h.account.clone(),
        token: h.token.clone(),
        other_token: h.other_token.clone(),
        spending: h.spending.clone(),
        allowlist: h.allowlist.clone(),
        owner: h.owner.clone(),
        agent: h.agent.clone(),
        agent_key: h.agent_key.clone(),
        agent_rule: h.agent_rule,
        a: h.a.clone(),
        b: h.b.clone(),
        c: h.c.clone(),
        nonce: Cell::new(h.nonce.get()),
    }
}

trait SignerExt {
    fn verifier(self) -> Address;
}

impl SignerExt for Signer {
    fn verifier(self) -> Address {
        match self {
            Signer::External(verifier, _) => verifier,
            Signer::Delegated(addr) => addr,
        }
    }
}
