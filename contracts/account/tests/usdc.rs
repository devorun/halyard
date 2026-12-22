//! The agent rule on Circle's testnet USDC, with the policies exactly as deployed (no contract change).
//!
//! The token is the Stellar Asset Contract (SAC) of the asset `USDC` issued by Circle's testnet issuer,
//! instantiated in the test host under the testnet network ID, so it even gets the testnet contract address
//! (`docs/SPIKE.md` section 14). The balances are local to the test host: nothing here is Circle's USDC.
//!
//! Same method as `max_payment.rs`: every agent call carries a hand-built authorization entry with a real
//! Ed25519 signature, so the host runs `__check_auth` → Ed25519 verifier → every policy. The owner signs with
//! a MOCK ML-DSA verifier (see `agent_scenarios.rs`). Auth is mocked only for the issuer's `mint` in setup.
extern crate std;

use std::{cell::Cell, rc::Rc};

use ed25519_dalek::{Signer as _, SigningKey};
use halyard_account::HalyardAccount;
use halyard_allowlist_policy::{AllowlistError, AllowlistParams, AllowlistPolicy};
use halyard_ed25519_verifier::Ed25519Verifier;
use halyard_max_payment_policy::{MaxPaymentError, MaxPaymentParams, MaxPaymentPolicy};
use halyard_spending_limit_policy::{
    SpendingLimitAccountParams, SpendingLimitError, SpendingLimitPolicy, SpendingLimitPolicyClient,
};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl, map,
    testutils::{Address as _, BytesN as _, Ledger as _, MuxedAddress as _},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{
        self, Hash as XdrHash, HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs, Limits,
        ScAddress, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry, SorobanAuthorizedFunction,
        SorobanAuthorizedInvocation, SorobanCredentials, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, Error, IntoVal, Map, MuxedAddress, String, Symbol, TryFromVal, Val, Vec,
};
use stellar_accounts::smart_account::{AuthDigestPreimage, AuthPayload, ContextRuleType, Signer, SmartAccountError};

const TESTNET: &str = "Test SDF Network ; September 2015";
/// Circle's testnet issuer and the testnet address of its SAC (sources: `docs/SPIKE.md` section 14).
const USDC_ISSUER: &str = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC_SAC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

/// One USDC in its smallest unit (7 decimals).
const USDC: i128 = 10_000_000;
const LIMIT: i128 = 5 * USDC;
const CAP: i128 = 3 * USDC;
const BALANCE: i128 = 20 * USDC;
const PERIOD_LEDGERS: u32 = 120;
const OWNER_RULE: u32 = 0;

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

struct Halyard {
    e: Env,
    account: Address,
    usdc: Address,
    spending: Address,
    owner: Signer,
    agent: Signer,
    agent_key: SigningKey,
    agent_rule: u32,
    /// Listed account with a USDC trustline.
    a: Address,
    /// Listed contract (contracts need no trustline).
    b: Address,
    /// Contract that is not on the list.
    c: Address,
    /// Listed account that exists but has no USDC trustline.
    no_trustline: Address,
    nonce: Cell<i64>,
}

fn account_id(who: &Address) -> xdr::AccountId {
    let ScAddress::Account(id) = ScAddress::from(who) else { panic!("account address") };
    id
}

fn usdc_asset(e: &Env) -> xdr::AlphaNum4 {
    xdr::AlphaNum4 { asset_code: xdr::AssetCode4(*b"USDC"), issuer: account_id(&Address::from_str(e, USDC_ISSUER)) }
}

fn put(e: &Env, key: xdr::LedgerKey, data: xdr::LedgerEntryData) {
    let entry = xdr::LedgerEntry { data, last_modified_ledger_seq: 0, ext: xdr::LedgerEntryExt::V0 };
    e.host().add_ledger_entry(&Rc::new(key), &Rc::new(entry), None).unwrap();
}

fn add_account(e: &Env, who: &Address) {
    let account_id = account_id(who);
    put(
        e,
        xdr::LedgerKey::Account(xdr::LedgerKeyAccount { account_id: account_id.clone() }),
        xdr::LedgerEntryData::Account(xdr::AccountEntry {
            account_id,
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
    );
}

fn add_trustline(e: &Env, who: &Address) {
    let account_id = account_id(who);
    let asset = xdr::TrustLineAsset::CreditAlphanum4(usdc_asset(e));
    put(
        e,
        xdr::LedgerKey::Trustline(xdr::LedgerKeyTrustLine { account_id: account_id.clone(), asset: asset.clone() }),
        xdr::LedgerEntryData::Trustline(xdr::TrustLineEntry {
            account_id,
            asset,
            balance: 0,
            limit: i64::MAX,
            flags: xdr::TrustLineFlags::AuthorizedFlag as u32,
            ext: xdr::TrustLineEntryExt::V0,
        }),
    );
}

fn setup() -> Halyard {
    let e = Env::default();
    e.ledger().set_sequence_number(1_000);
    let network_id = e.crypto().sha256(&Bytes::from_slice(&e, TESTNET.as_bytes())).to_array();
    e.ledger().set_network_id(network_id);

    let mldsa = e.register(MockMlDsaVerifier, ());
    let key_data = BytesN::<32>::random(&e);
    let account = e.register(HalyardAccount, (mldsa.clone(), key_data.clone()));
    let owner = Signer::External(mldsa, key_data.into());
    let agent_key = SigningKey::from_bytes(&[42u8; 32]); // test-only key
    let agent =
        Signer::External(e.register(Ed25519Verifier, ()), Bytes::from_array(&e, agent_key.verifying_key().as_bytes()));

    add_account(&e, &Address::from_str(&e, USDC_ISSUER));
    let asset = xdr::Asset::CreditAlphanum4(usdc_asset(&e)).to_xdr(Limits::none()).unwrap();
    let usdc = e.deployer().with_stellar_asset(Bytes::from_slice(&e, &asset)).deploy();
    e.mock_all_auths();
    StellarAssetClient::new(&e, &usdc).mint(&account, &BALANCE);
    e.set_auths(&[]); // no mocked auth from here on

    let a = MuxedAddress::generate(&e).address();
    add_account(&e, &a);
    add_trustline(&e, &a);
    let no_trustline = MuxedAddress::generate(&e).address();
    add_account(&e, &no_trustline);
    let b = Address::generate(&e);
    let c = Address::generate(&e);

    let spending = e.register(SpendingLimitPolicy, ());
    let allowlist = e.register(AllowlistPolicy, ());
    let max = e.register(MaxPaymentPolicy, ());
    let policies: Map<Address, Val> = map![
        &e,
        (
            spending.clone(),
            SpendingLimitAccountParams { spending_limit: LIMIT, period_ledgers: PERIOD_LEDGERS }.into_val(&e)
        ),
        (
            allowlist,
            AllowlistParams {
                token: usdc.clone(),
                recipients: vec![&e, a.clone(), b.clone(), no_trustline.clone()]
            }
            .into_val(&e)
        ),
        (max, MaxPaymentParams { max_payment: CAP }.into_val(&e)),
    ];

    let h = Halyard {
        e,
        account,
        usdc,
        spending,
        owner,
        agent,
        agent_key,
        agent_rule: 1, // rule 0 is the owner's
        a,
        b,
        c,
        no_trustline,
        nonce: Cell::new(1),
    };
    let args: Vec<Val> = (
        ContextRuleType::CallContract(h.usdc.clone()),
        String::from_str(&h.e, "usdc agent"),
        Option::<u32>::None,
        vec![&h.e, h.agent.clone()],
        policies,
    )
        .into_val(&h.e);
    assert!(call(&h, true, &h.account, "add_context_rule", args), "owner adds the agent rule");
    h
}

/// The signed `AuthPayload` for one signer and one rule.
fn auth_payload(h: &Halyard, as_owner: bool, signature_payload: BytesN<32>) -> AuthPayload {
    let e = &h.e;
    let context_rule_ids = vec![e, if as_owner { OWNER_RULE } else { h.agent_rule }];
    let digest = AuthDigestPreimage {
        account: h.account.clone(),
        signature_payload,
        context_rule_ids: context_rule_ids.clone(),
    }
    .digest(e);
    let (signer, signature) = if as_owner {
        (h.owner.clone(), Bytes::from(digest))
    } else {
        (h.agent.clone(), Bytes::from_array(e, &h.agent_key.sign(&digest.to_array()).to_bytes()))
    };
    AuthPayload { signers: map![e, (signer, signature)], context_rule_ids }
}

fn to_scval(e: &Env, v: &Val) -> ScVal {
    ScVal::try_from_val(e, v).unwrap()
}

/// Signs `contract.fn_name(args)` as the smart account and invokes it. True if it succeeded.
fn call(h: &Halyard, as_owner: bool, contract: &Address, fn_name: &str, args: Vec<Val>) -> bool {
    let e = &h.e;
    let invocation = SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: contract.into(),
            function_name: fn_name.try_into().unwrap(),
            args: std::vec::Vec::from_iter(args.iter().map(|v| to_scval(e, &v))).try_into().unwrap(),
        }),
        sub_invocations: VecM::default(),
    };
    let nonce = h.nonce.replace(h.nonce.get() + 1);
    let signature_expiration_ledger = e.ledger().sequence() + 100;
    let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
        network_id: XdrHash(e.ledger().get().network_id),
        nonce,
        signature_expiration_ledger,
        invocation: invocation.clone(),
    });
    let preimage = Bytes::from_slice(e, &preimage.to_xdr(Limits::none()).unwrap());
    let payload = auth_payload(h, as_owner, e.crypto().sha256(&preimage).to_bytes());
    e.set_auths(&[SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&h.account).into(),
            nonce,
            signature_expiration_ledger,
            signature: to_scval(e, &payload.into_val(e)),
        }),
        root_invocation: invocation,
    }]);
    matches!(e.try_invoke_contract::<Val, Error>(contract, &Symbol::new(e, fn_name), args), Ok(Ok(_)))
}

fn transfer_args(h: &Halyard, to: &Address, amount: i128) -> Vec<Val> {
    (h.account.clone(), to.clone(), amount).into_val(&h.e)
}

fn pay(h: &Halyard, to: &Address, amount: i128) -> bool {
    call(h, false, &h.usdc, "transfer", transfer_args(h, to, amount))
}

/// The error `__check_auth` gives an agent `transfer` on `token`; None if every policy admits it.
fn reason(h: &Halyard, token: &Address, to: &Address, amount: i128) -> Option<Error> {
    let e = &h.e;
    let signature_payload = BytesN::<32>::random(e);
    let payload: Val = auth_payload(h, false, signature_payload.clone()).into_val(e);
    let context = Context::Contract(ContractContext {
        contract: token.clone(),
        fn_name: Symbol::new(e, "transfer"),
        args: transfer_args(h, to, amount),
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

fn balance(h: &Halyard, who: &Address) -> i128 {
    TokenClient::new(&h.e, &h.usdc).balance(who)
}

fn spent(h: &Halyard) -> i128 {
    SpendingLimitPolicyClient::new(&h.e, &h.spending)
        .get_spending_limit_data(&h.agent_rule, &h.account)
        .cached_total_spent
}

#[test]
fn the_token_is_the_testnet_usdc_sac_with_7_decimals() {
    let h = setup();
    let token = TokenClient::new(&h.e, &h.usdc);
    assert_eq!(h.usdc, Address::from_str(&h.e, USDC_SAC));
    assert_eq!(token.decimals(), 7);
    assert_eq!(token.symbol(), String::from_str(&h.e, "USDC"));
    assert_eq!(token.name(), String::from_str(&h.e, &std::format!("USDC:{USDC_ISSUER}")));
}

#[test]
fn payments_within_cap_and_limit_pass_then_the_limit_refuses() {
    let h = setup();
    assert!(pay(&h, &h.a, 2 * USDC), "A 2 USDC");
    assert!(pay(&h, &h.b, CAP), "B 3 USDC: exactly the cap, and it fills the 5 USDC limit");
    assert_eq!((balance(&h, &h.a), balance(&h, &h.b)), (2 * USDC, CAP));
    assert_eq!(spent(&h), LIMIT);

    // One smallest unit (0.0000001 USDC) over the window's limit.
    assert!(!pay(&h, &h.a, 1));
    assert_eq!(reason(&h, &h.usdc, &h.a, 1), code(SpendingLimitError::SpendingLimitExceeded as u32));
    assert_eq!(balance(&h, &h.account), BALANCE - LIMIT);
}

#[test]
fn unlisted_recipient_and_payment_over_the_cap_are_refused() {
    let h = setup();
    assert!(!pay(&h, &h.c, USDC));
    assert_eq!(reason(&h, &h.usdc, &h.c, USDC), code(AllowlistError::RecipientNotAllowed as u32));
    assert!(!pay(&h, &h.a, CAP + 1));
    assert_eq!(reason(&h, &h.usdc, &h.a, CAP + 1), code(MaxPaymentError::MaxPaymentExceeded as u32));
    assert_eq!((balance(&h, &h.account), spent(&h)), (BALANCE, 0));
}

/// The cap is per transfer: a payment above it goes through in parts, and the spending limit bounds the total.
#[test]
fn split_payments_pass_the_cap_and_stop_at_the_limit() {
    let h = setup();
    assert!(!pay(&h, &h.a, 4 * USDC), "4 USDC at once is over the 3 USDC cap");
    assert!(pay(&h, &h.a, 2 * USDC) && pay(&h, &h.a, 2 * USDC), "the same 4 USDC in two parts");
    assert!(!pay(&h, &h.a, 2 * USDC), "6 USDC in total is over the 5 USDC limit");
    assert_eq!(balance(&h, &h.a), 4 * USDC);
}

/// The rule is bound to USDC: the same key and rule cannot move XLM (or any other token).
#[test]
fn the_usdc_rule_cannot_move_xlm() {
    let h = setup();
    let native = xdr::Asset::Native.to_xdr(Limits::none()).unwrap();
    let xlm = h.e.deployer().with_stellar_asset(Bytes::from_slice(&h.e, &native)).deploy();
    assert!(!call(&h, false, &xlm, "transfer", transfer_args(&h, &h.a, 1)));
    assert_eq!(reason(&h, &xlm, &h.a, 1), code(SmartAccountError::UnvalidatedContext as u32));
}

/// A listed account without a USDC trustline: the policies admit the call, the SAC refuses it, and the whole
/// transaction (with the recorded spend) rolls back. The client therefore checks the trustline before sending.
#[test]
fn a_recipient_without_a_trustline_fails_in_the_token_and_spends_nothing() {
    let h = setup();
    assert!(!pay(&h, &h.no_trustline, USDC));
    assert_eq!((balance(&h, &h.account), spent(&h)), (BALANCE, 0));
    assert_eq!(reason(&h, &h.usdc, &h.no_trustline, USDC), None);
}

#[test]
fn after_the_owner_removes_the_rule_the_agent_cannot_pay() {
    let h = setup();
    assert!(pay(&h, &h.a, USDC));
    assert!(call(&h, true, &h.account, "remove_context_rule", (h.agent_rule,).into_val(&h.e)));
    assert!(!pay(&h, &h.a, USDC));
    assert_eq!(reason(&h, &h.usdc, &h.a, USDC), code(SmartAccountError::ContextRuleNotFound as u32));
    assert_eq!(balance(&h, &h.a), USDC);
}
