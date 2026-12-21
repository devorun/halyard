// "Migrate from my wallet (testnet)": connect a browser wallet, review the exact transfer, sign it in the
// wallet, submit it. This chunk and the wallet modules load only after the user clicks "Connect wallet".
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { PenLine, RefreshCw, Unplug } from "lucide-react";
import { formatXlm } from "../../../packages/client/src/index.ts";
import { humanError } from "../lib/errors.ts";
import type { Vault } from "../lib/vault.ts";
import { WalletError, connectWallet, prepareMigration, signMigration, submitMigration, type ConnectedWallet, type PreparedMigration } from "../lib/wallet.ts";
import type { WalletOption } from "../lib/wallet-modules.ts";
import { AddressLink, ErrorText, TxLink } from "./ui.tsx";

const text = (e: unknown) => (e instanceof WalletError ? e.message : humanError(e));

type Busy = null | "connect" | "review" | "sign" | "send";

export default function WalletMigrate({ vault, onWallet, onClose, onDone, log }: {
  vault: Vault;
  onWallet: (address: string | null) => void;
  onClose: () => void;
  onDone: () => void;
  log: (text: string, tx?: string) => void;
}) {
  const [options, setOptions] = useState<WalletOption[] | null>(null);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [amount, setAmount] = useState("100");
  const [prepared, setPrepared] = useState<PreparedMigration | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [tx, setTx] = useState<string | null>(null);
  // Set on disconnect / close: a wallet answer that comes back later is dropped, not acted on.
  const session = useRef(0);
  useEffect(() => () => void session.current++, []);

  const scan = useCallback(async () => {
    setOptions(null);
    setError(null);
    try {
      const { findWallets } = await import("../lib/wallet-modules.ts");
      setOptions(await findWallets());
    } catch (e) {
      setOptions([]);
      setError(text(e));
    }
  }, []);
  useEffect(() => void scan(), [scan]);

  const readBalance = useCallback((address: string) => {
    const s = session.current;
    vault.client.balance(address).then(
      (b) => s === session.current && setBalance(b),
      () => s === session.current && setBalance(null),
    );
  }, [vault]);

  /** Runs one step; its result counts only if the wallet is still connected when it arrives. */
  async function step(kind: Exclude<Busy, null>, fn: (live: () => boolean) => Promise<void>) {
    const s = session.current;
    const live = () => s === session.current;
    setBusy(kind);
    setError(null);
    try {
      await fn(live);
    } catch (e) {
      if (live()) setError(text(e));
    } finally {
      if (live()) setBusy(null);
    }
  }

  const connect = (o: WalletOption) =>
    step("connect", async (live) => {
      const w = await connectWallet(o.module);
      if (!live()) return;
      setWallet(w);
      onWallet(w.address);
      readBalance(w.address);
    });

  function disconnect() {
    session.current++;
    onWallet(null);
    onClose();
  }

  const review = (e: FormEvent) => {
    e.preventDefault();
    if (!wallet) return;
    void step("review", async (live) => {
      setTx(null);
      const p = await prepareMigration(vault, wallet, amount.trim());
      if (!live()) return;
      setPrepared(p);
      readBalance(wallet.address);
    });
  };

  const sign = () => {
    if (!wallet || !prepared) return;
    void step("sign", async (live) => {
      const signed = await signMigration(wallet, prepared);
      if (!live()) return;
      setBusy("send");
      // One signature, one submission: a failed transfer needs a new review.
      setPrepared(null);
      const o = await submitMigration(signed);
      log(`Migrated ${formatXlm(prepared.review.amount)} XLM from your wallet to the vault`, o.hash);
      onDone();
      if (!live()) return;
      setTx(o.hash);
      readBalance(wallet.address);
    });
  };

  if (!wallet) {
    const installed = options?.filter((o) => o.installed) ?? [];
    return (
      <div className="wallet">
        <div aria-live="polite">
          {options === null && <p className="small muted">Looking for wallet extensions…</p>}
          {options !== null && installed.length === 0 && (
            <p className="small">
              No supported wallet extension found. Supported:{" "}
              {options.map((o, i) => (
                <span key={o.module.productId}>
                  {i > 0 && ", "}
                  <a href={o.module.productUrl} target="_blank" rel="noreferrer noopener">{o.module.productName}</a>
                </span>
              ))}
              . After installing one you have to reload this page, which forgets the vault's keys: <strong>download the encrypted backup first.</strong>
            </p>
          )}
        </div>
        <div className="row">
          {installed.map((o) => (
            <button key={o.module.productId} onClick={() => void connect(o)} disabled={busy !== null}>
              {busy === "connect" ? "Waiting for the wallet…" : `Connect ${o.module.productName}`}
            </button>
          ))}
          {options !== null && installed.length === 0 && (
            <button onClick={() => void scan()}><RefreshCw size={14} aria-hidden /> Look again</button>
          )}
          <button onClick={disconnect}>Cancel</button>
        </div>
        <ErrorText error={error} />
      </div>
    );
  }

  return (
    <div className="wallet">
      <div className="row">
        <span className="small">
          {wallet.name}: <AddressLink id={wallet.address} />
          {balance !== null && <> · {formatXlm(balance)} XLM</>}
        </span>
        <span className="tag">testnet</span>
        <button onClick={disconnect}><Unplug size={14} aria-hidden /> Disconnect</button>
      </div>
      {!prepared && (
        <form onSubmit={review} className="row end">
          <div className="grow">
            <label htmlFor="wallet-amount">Amount from your wallet (XLM)</label>
            <input id="wallet-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={busy !== null} />
          </div>
          <button type="submit" disabled={busy !== null}>{busy === "review" ? "Preparing…" : busy === "send" ? "Sending…" : "Review transfer"}</button>
        </form>
      )}
      {prepared && (
        <div className="wallet-review" role="group" aria-label="Transaction to sign">
          <p className="small"><strong>Your wallet will sign exactly this:</strong></p>
          <dl className="kv">
            <dt>Action</dt>
            <dd>Transfer native XLM (Stellar testnet)</dd>
            <dt>Amount</dt>
            <dd><strong>{formatXlm(prepared.review.amount)} XLM</strong></dd>
            <dt>To (your vault)</dt>
            <dd className="mono small">{prepared.review.to}</dd>
            <dt>From (your wallet)</dt>
            <dd className="mono small">{prepared.review.from}</dd>
            <dt>Highest fee</dt>
            <dd>{formatXlm(prepared.review.maxFee)} XLM</dd>
          </dl>
          <p className="small muted">Compare the recipient and the amount in the wallet before you approve. Halyard never asks for your secret key or recovery phrase.</p>
          <div className="row">
            <button className="primary" onClick={sign} disabled={busy !== null}>
              <PenLine size={16} aria-hidden /> {busy === "sign" ? "Approve in your wallet…" : `Sign with ${wallet.name}`}
            </button>
            <button onClick={() => setPrepared(null)} disabled={busy !== null}>Change</button>
          </div>
        </div>
      )}
      {tx && <p className="small ok-text">Migrated from your wallet · <TxLink hash={tx} /></p>}
      <ErrorText error={error} />
    </div>
  );
}
