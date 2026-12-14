//! Wiring tests for the account on soroban-sdk 28.
//!
//! The real ML-DSA verifier needs Protocol 30 host functions, which the
//! soroban-sdk 28 test host does not have, so these tests use a MOCK verifier
//! that accepts a signature only if `sig_data` equals the digest it was asked
//! to check. That proves the account routes `__check_auth` to the external
//! verifier with OpenZeppelin's 0.8.0 auth digest. Real ML-DSA verification is
//! covered by the verifier's own tests and by the testnet spike.
extern crate std;

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl,
    testutils::{Address as _, BytesN as _},
    vec, Address, Bytes, BytesN, Env, IntoVal, Map, Symbol, Val, Vec,
};
use stellar_accounts::smart_account::{AuthDigestPreimage, AuthPayload, Signer, SmartAccountError};

use crate::{HalyardAccount, HalyardAccountClient};

/// MOCK verifier: valid iff `sig_data == hash`.
#[contract]
struct MockVerifier;

#[contractimpl]
impl MockVerifier {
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

struct Setup {
    env: Env,
    account: Address,
    signer: Signer,
}

fn setup() -> Setup {
    let env = Env::default();
    let verifier = env.register(MockVerifier, ());
    let key_data = BytesN::<32>::random(&env);
    let account = env.register(HalyardAccount, (verifier.clone(), key_data.clone()));
    let signer = Signer::External(verifier, key_data.into());
    Setup { env, account, signer }
}

fn transfer_context(e: &Env, account: &Address) -> Vec<Context> {
    let token = Address::generate(e);
    let to = Address::generate(e);
    vec![
        e,
        Context::Contract(ContractContext {
            contract: token,
            fn_name: Symbol::new(e, "transfer"),
            args: (account.clone(), to, 10_i128).into_val(e),
        }),
    ]
}

fn auth_payload(e: &Env, signer: &Signer, sig: Bytes, rule_ids: Vec<u32>) -> Val {
    let mut signers = Map::new(e);
    signers.set(signer.clone(), sig);
    AuthPayload { signers, context_rule_ids: rule_ids }.into_val(e)
}

fn digest(e: &Env, account: &Address, payload: &BytesN<32>, rule_ids: &Vec<u32>) -> Bytes {
    AuthDigestPreimage {
        account: account.clone(),
        signature_payload: payload.clone(),
        context_rule_ids: rule_ids.clone(),
    }
    .digest(e)
    .into()
}

#[test]
fn constructor_installs_one_default_rule_with_the_external_signer() {
    let s = setup();
    let client = HalyardAccountClient::new(&s.env, &s.account);
    let rule = client.get_context_rule(&0);
    assert_eq!(rule.signers, vec![&s.env, s.signer.clone()]);
    assert_eq!(rule.policies.len(), 0);
}

#[test]
fn authorizes_when_the_signature_covers_the_0_8_0_auth_digest() {
    let s = setup();
    let e = &s.env;
    let payload = BytesN::<32>::random(e);
    let rules = vec![e, 0u32];
    let sig = digest(e, &s.account, &payload, &rules);
    let res = e.try_invoke_contract_check_auth::<SmartAccountError>(
        &s.account,
        &payload,
        auth_payload(e, &s.signer, sig, rules),
        &transfer_context(e, &s.account),
    );
    assert_eq!(res, Ok(()));
}

#[test]
fn rejects_a_signature_over_the_raw_signature_payload() {
    // What a pre-0.8.0 style client might sign: the host payload itself.
    let s = setup();
    let e = &s.env;
    let payload = BytesN::<32>::random(e);
    let res = e.try_invoke_contract_check_auth::<SmartAccountError>(
        &s.account,
        &payload,
        auth_payload(e, &s.signer, payload.clone().into(), vec![e, 0u32]),
        &transfer_context(e, &s.account),
    );
    assert!(res.is_err());
}

#[test]
fn rejects_a_digest_bound_to_another_account() {
    let s = setup();
    let e = &s.env;
    let payload = BytesN::<32>::random(e);
    let rules = vec![e, 0u32];
    let other = Address::generate(e);
    let sig = digest(e, &other, &payload, &rules);
    let res = e.try_invoke_contract_check_auth::<SmartAccountError>(
        &s.account,
        &payload,
        auth_payload(e, &s.signer, sig, rules),
        &transfer_context(e, &s.account),
    );
    assert!(res.is_err());
}

#[test]
fn rejects_an_unknown_context_rule() {
    let s = setup();
    let e = &s.env;
    let payload = BytesN::<32>::random(e);
    let rules = vec![e, 7u32];
    let sig = digest(e, &s.account, &payload, &rules);
    let res = e.try_invoke_contract_check_auth::<SmartAccountError>(
        &s.account,
        &payload,
        auth_payload(e, &s.signer, sig, rules),
        &transfer_context(e, &s.account),
    );
    assert!(res.is_err());
}
