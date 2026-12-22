// The patched x402 verifier: what it lets through and what it still refuses. No network.
//   npm run test:x402
import assert from "node:assert/strict";
import { test } from "node:test";
import { Address, Asset, Keypair, Networks, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme as PublishedScheme } from "@x402/stellar/exact/facilitator";
import { DEFAULT_MAX_FEE_STROOPS, loadPatchedScheme, maxFeeStroops } from "./patched-verifier.ts";

type Verdict = { isValid: boolean; invalidReason?: string } | undefined;
interface EventCheck {
  validateSimulationEvents(events: xdr.DiagnosticEvent[], from: string, to: string, amount: bigint, asset: string): Verdict;
}

const PatchedScheme = await loadPatchedScheme();
const signer = createEd25519Signer(Keypair.random().secret());
// validateSimulationEvents is private in the types; it is the method the patch changes.
const patched = new PatchedScheme([signer]) as unknown as EventCheck;
const published = new PublishedScheme([signer]) as unknown as EventCheck;

const contract = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const ASSET = Asset.native().contractId(Networks.TESTNET);
const VAULT = contract(1);
const SPENDING_LIMIT = contract(2);
const ALLOWLIST = contract(3);
const OTHER_TOKEN = contract(4);
const SELLER = Keypair.random().publicKey();
const OTHER = Keypair.random().publicKey();
const AMOUNT = 60_000_000n;

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const addr = (a: string) => Address.fromString(a).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });

function event(emitter: string | null, topics: xdr.ScVal[], data: xdr.ScVal = i128(AMOUNT), type: "contract" | "diagnostic" = "contract"): xdr.DiagnosticEvent {
  return new xdr.DiagnosticEvent({
    inSuccessfulContractCall: true,
    event: new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: emitter === null ? null : new xdr.ContractId(StrKey.decodeContract(emitter)),
      type: xdr.ContractEventType[type],
      body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data })),
    }),
  });
}

const transfer = (emitter = ASSET, from = VAULT, to = SELLER, amount = AMOUNT) =>
  event(emitter, [sym("transfer"), addr(from), addr(to), xdr.ScVal.scvString("native")], i128(amount));
const allowlistEvent = event(ALLOWLIST, [sym("allowlist_enforced"), addr(VAULT)]);
const limitEvent = event(SPENDING_LIMIT, [sym("spending_limit_enforced"), addr(VAULT)]);

const check = (v: EventCheck, events: xdr.DiagnosticEvent[]) => v.validateSimulationEvents(events, VAULT, SELLER, AMOUNT, ASSET);
const refused = (v: EventCheck, events: xdr.DiagnosticEvent[], reason: string) => {
  const got = check(v, events);
  assert.equal(got?.isValid, false);
  assert.equal(got?.invalidReason, reason);
};
const P = "invalid_exact_stellar_payload_";

test("policy events next to the payment: published verifier refuses, patched verifier accepts", () => {
  const events = [allowlistEvent, limitEvent, transfer()];
  refused(published, events, `${P}event_not_transfer`);
  assert.equal(check(patched, events), undefined);
});

test("an event of the smart account itself is ignored", () => {
  assert.equal(check(patched, [event(VAULT, [sym("context_rule_used"), addr(VAULT)]), transfer()]), undefined);
});

test("a plain payment is still accepted", () => {
  assert.equal(check(patched, [transfer()]), undefined);
});

test("policy events alone do not make a payment", () => {
  refused(patched, [allowlistEvent, limitEvent], `${P}no_transfer_events`);
});

test("a second transfer of the asset is refused", () => {
  refused(patched, [limitEvent, transfer(), transfer(ASSET, VAULT, OTHER, 1n)], `${P}multiple_transfers`);
});

test("a balance change reported by any other contract is refused", () => {
  refused(patched, [transfer(OTHER_TOKEN, VAULT, OTHER, 1n), transfer()], `${P}event_wrong_asset`);
  for (const name of ["mint", "burn", "clawback"]) {
    refused(patched, [limitEvent, event(OTHER_TOKEN, [sym(name), addr(VAULT)]), transfer()], `${P}event_not_transfer`);
    refused(patched, [transfer(), event(SPENDING_LIMIT, [sym(name), addr(VAULT), addr(OTHER)])], `${P}event_not_transfer`);
  }
  // A transfer event in a non-standard shape is not waved through either.
  refused(patched, [event(OTHER_TOKEN, [sym("transfer")]), transfer()], `${P}event_not_transfer`);
});

test("every non-transfer event of the asset contract is refused", () => {
  for (const name of ["mint", "burn", "clawback", "approve", "set_admin", "spending_limit_enforced"]) {
    refused(patched, [event(ASSET, [sym(name), addr(VAULT), addr(OTHER)]), transfer()], `${P}event_not_transfer`);
  }
});

test("wrong sender, recipient or amount is refused", () => {
  refused(patched, [limitEvent, transfer(ASSET, OTHER)], `${P}event_wrong_from`);
  refused(patched, [limitEvent, transfer(ASSET, VAULT, OTHER)], `${P}event_wrong_to`);
  refused(patched, [limitEvent, transfer(ASSET, VAULT, SELLER, AMOUNT + 1n)], `${P}event_wrong_amount`);
});

test("an event that cannot be attributed or named is refused", () => {
  refused(patched, [event(null, [sym("spending_limit_enforced"), addr(VAULT)]), transfer()], `${P}event_not_transfer`);
  refused(patched, [event(OTHER_TOKEN, []), transfer()], `${P}event_not_transfer`);
  refused(patched, [event(OTHER_TOKEN, [xdr.ScVal.scvString("transfer"), addr(VAULT), addr(OTHER)]), transfer()], `${P}event_not_transfer`);
});

/** The same event, but from a contract call that failed and was rolled back. */
const failed = (e: xdr.DiagnosticEvent) => new xdr.DiagnosticEvent({ inSuccessfulContractCall: false, event: e.event });

test("an event of a failed sub-call is not counted: it is no payment and does not spoil one", () => {
  assert.equal(check(published, [failed(transfer())]), undefined); // the published verifier takes it for a payment
  refused(patched, [failed(transfer())], `${P}no_transfer_events`);
  refused(patched, [allowlistEvent, limitEvent, failed(transfer())], `${P}no_transfer_events`);
  assert.equal(check(patched, [failed(transfer()), limitEvent, transfer()]), undefined);
  assert.equal(check(patched, [failed(transfer(OTHER_TOKEN, VAULT, OTHER, 1n)), transfer()]), undefined);
  // What did happen is still checked in full.
  refused(patched, [failed(transfer()), transfer(ASSET, VAULT, OTHER)], `${P}event_wrong_to`);
  refused(patched, [failed(limitEvent), transfer(), transfer()], `${P}multiple_transfers`);
});

test("fee ceiling: configurable, 50 XLM by default", () => {
  assert.equal(maxFeeStroops(undefined), DEFAULT_MAX_FEE_STROOPS);
  assert.equal(maxFeeStroops("750000"), 750_000);
  for (const bad of ["0", "-1", "1e6", "abc", "1.5"]) assert.throws(() => maxFeeStroops(bad));
});
