import { describe, expect, test, vi } from "vitest";
import { Account, Asset, Keypair, Memo, Networks, Operation, StrKey, TransactionBuilder, xdr, type Transaction } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE, expectedInvocation, transferOp } from "../../../packages/client/src/index.ts";
import { parseMigrationAmount } from "./vault.ts";
import { findWallets } from "./wallet-modules.ts";
import { WalletError, checkMigrationTx, checkSignedTx, connectWallet, requireTestnet, signMigration, walletErrorText, type ConnectedWallet, type MigrationExpectation, type WalletModule } from "./wallet.ts";

const user = Keypair.random();
const contract = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const vault = contract(9);
const token = Asset.native().contractId(TESTNET_PASSPHRASE);
const want: MigrationExpectation = { from: user.publicKey(), vault, token, amount: 1_250_000_000n };

const sourceAuth = (op: xdr.Operation, subInvocations: xdr.SorobanAuthorizedInvocation[] = []) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: expectedInvocation(op).function, subInvocations }),
  });

const good = (over: Partial<MigrationExpectation> = {}) => {
  const w = { ...want, ...over };
  return transferOp(w.token, w.from, w.vault, w.amount, [sourceAuth(transferOp(w.token, w.from, w.vault, w.amount))]);
};

function build(ops: xdr.Operation[], o: { source?: string; passphrase?: string; memo?: Memo; timeout?: number } = {}): Transaction {
  const b = new TransactionBuilder(new Account(o.source ?? user.publicKey(), "1"), { fee: "40000", networkPassphrase: o.passphrase ?? TESTNET_PASSPHRASE });
  for (const op of ops) b.addOperation(op);
  if (o.memo) b.addMemo(o.memo);
  return b.setTimeout(o.timeout ?? 600).build();
}

function fakeWallet(over: Partial<WalletModule> = {}, signer = user): WalletModule {
  return {
    productId: "fake",
    productName: "Fake",
    productUrl: "https://example.org",
    isAvailable: async () => true,
    getAddress: async () => ({ address: user.publicKey() }),
    getNetwork: async () => ({ network: "TESTNET", networkPassphrase: TESTNET_PASSPHRASE }),
    signTransaction: async (x: string) => {
      const tx = TransactionBuilder.fromXDR(x, TESTNET_PASSPHRASE);
      tx.sign(signer);
      return { signedTxXdr: tx.toXDR() };
    },
    ...over,
  };
}
const connected = (module: WalletModule): ConnectedWallet => ({ module, name: module.productName, address: user.publicKey() });

describe("wallet network check", () => {
  test("testnet is accepted and the address comes back", async () => {
    expect(await connectWallet(fakeWallet())).toMatchObject({ name: "Fake", address: user.publicKey() });
  });

  test("mainnet is refused with a clear message", async () => {
    const m = fakeWallet({ getNetwork: async () => ({ network: "PUBLIC", networkPassphrase: Networks.PUBLIC }) });
    await expect(connectWallet(m)).rejects.toThrow(/set to the public network \(mainnet\).*testnet only: switch the wallet to Testnet/);
  });

  test("another network, a missing passphrase and a failing getNetwork are refused too", async () => {
    expect(() => requireTestnet("W", { network: "FUTURENET", networkPassphrase: Networks.FUTURENET })).toThrow(/another network \(FUTURENET\)/);
    // The name alone is not trusted.
    expect(() => requireTestnet("W", { network: "TESTNET" })).toThrow(/did not say which network/);
    expect(() => requireTestnet("W", undefined)).toThrow(WalletError);
    const m = fakeWallet({ getNetwork: () => Promise.reject({ code: -3, message: "not supported" }) });
    await expect(connectWallet(m)).rejects.toThrow(/did not report its network: not supported/);
  });

  test("a declined connection and a non-G address are reported", async () => {
    await expect(connectWallet(fakeWallet({ getAddress: () => Promise.reject({ code: -4, message: "User declined access" }) }))).rejects.toThrow(/did not connect: User declined access/);
    await expect(connectWallet(fakeWallet({ getAddress: async () => ({ address: vault }) }))).rejects.toThrow(/did not return a G account/);
  });
});

describe("transaction content before signing", () => {
  test("the right transfer passes and the review is read from the transaction", () => {
    expect(checkMigrationTx(build([good()]), want)).toMatchObject({ from: user.publicKey(), to: vault, token, amount: 1_250_000_000n, maxFee: 40_000n });
  });

  test("a different recipient, amount, token or sender is refused", () => {
    expect(() => checkMigrationTx(build([good({ vault: contract(8) })]), want)).toThrow(/argument 1 differs/);
    expect(() => checkMigrationTx(build([good({ amount: want.amount + 1n })]), want)).toThrow(/argument 2 differs/);
    expect(() => checkMigrationTx(build([good({ token: contract(7) })]), want)).toThrow(/contract C/);
    expect(() => checkMigrationTx(build([good({ from: Keypair.random().publicKey() })]), want)).toThrow(/argument 0 differs/);
    expect(() => checkMigrationTx(build([good()], { source: Keypair.random().publicKey() }), want)).toThrow(/source account/);
  });

  test("another function, operation type or an extra operation is refused", () => {
    const op = good();
    if (op.body.type !== "invokeHostFunction") throw new Error("unreachable");
    const hf = op.body.invokeHostFunctionOp.hostFunction;
    if (hf.type !== "hostFunctionTypeInvokeContract") throw new Error("unreachable");
    const approve = Operation.invokeContractFunction({ contract: token, function: "approve", args: [...hf.invokeContract.args] });
    expect(() => checkMigrationTx(build([approve]), want)).toThrow(/function approve/);
    const pay = Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: "1" });
    expect(() => checkMigrationTx(build([pay]), want)).toThrow(/operation payment/);
    expect(() => checkMigrationTx(build([pay, pay]), want)).toThrow(/2 operations/);
  });

  test("hidden authorizations are refused", () => {
    const plain = transferOp(token, want.from, vault, want.amount);
    const steal = expectedInvocation(transferOp(token, want.from, contract(6), 1n));
    const withAuth = (auth: xdr.SorobanAuthorizationEntry[]) => build([transferOp(token, want.from, vault, want.amount, auth)]);
    expect(() => checkMigrationTx(withAuth([sourceAuth(plain, [steal])]), want)).toThrow(/authorization: 1 sub-invocations/);
    expect(() => checkMigrationTx(withAuth([sourceAuth(transferOp(token, want.from, contract(6), 1n))]), want)).toThrow(/authorization: argument 1/);
    expect(() => checkMigrationTx(withAuth([sourceAuth(plain), sourceAuth(plain)]), want)).toThrow(/2 authorizations/);
  });

  test("mainnet, a memo and a missing expiry are refused", () => {
    expect(() => checkMigrationTx(build([good()], { passphrase: Networks.PUBLIC }), want)).toThrow(/not a testnet transaction/);
    expect(() => checkMigrationTx(build([good()], { memo: Memo.text("x") }), want)).toThrow(/memo/);
    expect(() => checkMigrationTx(build([good()], { timeout: 0 }), want)).toThrow(/no expiry/);
  });

  test("the amount field is strict", () => {
    expect(parseMigrationAmount(" 12.5 ")).toBe(125_000_000n);
    for (const bad of ["", "0", "-1", "1,5", "1e3", "0.00000001"]) expect(() => parseMigrationAmount(bad), bad).toThrow(/positive XLM amount/);
  });
});

describe("wallet signature", () => {
  const tx = build([good()]);
  const prepared = { tx, want, review: checkMigrationTx(tx, want) };

  test("the reviewed transaction signed by the connected account is accepted", async () => {
    const signed = await signMigration(connected(fakeWallet()), prepared);
    expect(signed.signatures).toHaveLength(1);
    expect(signed.hash()).toEqual(tx.hash());
    expect(tx.signatures).toHaveLength(0);
  });

  test("a changed transaction, another signer, no signature or garbage is refused", async () => {
    const changed = build([good({ vault: contract(8) })]);
    changed.sign(user);
    expect(() => checkSignedTx(tx, changed.toXDR(), user.publicKey())).toThrow(/different transaction/);
    expect(() => checkSignedTx(tx, tx.toXDR(), user.publicKey())).toThrow(/not signed by the connected account/);
    expect(() => checkSignedTx(tx, "nonsense", user.publicKey())).toThrow(/did not return a signed transaction/);
    await expect(signMigration(connected(fakeWallet({}, Keypair.random())), prepared)).rejects.toThrow(/not signed by the connected account/);
  });

  test("the wallet is not asked to sign after a network switch, a bad transaction or expiry", async () => {
    const signTransaction = vi.fn();
    const main = fakeWallet({ signTransaction, getNetwork: async () => ({ network: "PUBLIC", networkPassphrase: Networks.PUBLIC }) });
    await expect(signMigration(connected(main), prepared)).rejects.toThrow(/mainnet/);
    const bad = { ...prepared, tx: build([good({ vault: contract(8) })]) };
    await expect(signMigration(connected(fakeWallet({ signTransaction })), bad)).rejects.toThrow(/not the migration you asked for/);
    await expect(signMigration(connected(fakeWallet({ signTransaction })), prepared, Date.now() + 600_000)).rejects.toThrow(/expired/);
    expect(signTransaction).not.toHaveBeenCalled();
  });

  test("a declined signature is reported in the wallet's words", async () => {
    const m = fakeWallet({ signTransaction: () => Promise.reject({ code: -4, message: "The user rejected this request." }) });
    await expect(signMigration(connected(m), prepared)).rejects.toThrow("Fake did not sign: The user rejected this request. Nothing was sent.");
    expect(walletErrorText(null)).toBe("unknown error from the wallet");
  });
});

test("only the four extension modules are offered, and none is found without an extension", async () => {
  const found = await findWallets();
  expect(found.map((w) => w.module.productId)).toEqual(["varial", "fordefi", "klever", "BitgetWallet"]);
  expect(found.every((w) => !w.installed)).toBe(true);
});
