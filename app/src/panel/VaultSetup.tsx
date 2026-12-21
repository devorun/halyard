// Step B of the panel: create or restore a vault, migrate XLM into it, encrypted backup.
import { Suspense, lazy, useState, type FormEvent } from "react";
import { Download, FileUp, Info, KeyRound, ShieldCheck, ShieldAlert, Upload, Vault as VaultIcon, Wallet } from "lucide-react";
import { formatXlm } from "../../../packages/client/src/index.ts";
import { MIN_PASSWORD_LENGTH, decryptBackup, encryptBackup, type VaultSecrets } from "../lib/backup.ts";
import { humanError } from "../lib/errors.ts";
import { PROGRESS_TARGET } from "../lib/progress.ts";
import { createVault, migrate, PAYER_HEADROOM_XLM, restoreVault, type Step, type Vault } from "../lib/vault.ts";
import { AddressLink, ErrorText, StepList, TxLink } from "./ui.tsx";

type Log = (text: string, tx?: string) => void;

// The wallet code (and Stellar Wallets Kit) loads only when the user clicks "Connect wallet".
const WalletMigrate = lazy(() => import("./WalletMigrate.tsx"));

export function StartCard({ onVault, onRestored, log, disabled }: { onVault: (v: Vault, steps: Step[]) => void; onRestored: (v: Vault, s: VaultSecrets) => void; log: Log; disabled: boolean }) {
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      let last: Step[] = [];
      const v = await createVault((st) => {
        last = st;
        setSteps(st);
      });
      for (const st of last) if (st.tx) log(st.label, st.tx);
      log(`Vault deployed: ${v.account}`);
      onVault(v, last);
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid">
      <section className="card" id={PROGRESS_TARGET.create} tabIndex={-1}>
        <h2 className="row"><VaultIcon size={18} aria-hidden /> Create a vault</h2>
        <p className="muted small">
          Generates an ML-DSA-65 owner key and a temporary testnet fee payer in this browser, funds the fee payer with
          Friendbot and deploys your own Halyard account. About 20 seconds; no wallet needed.
        </p>
        <button className="primary" onClick={create} disabled={busy || disabled}>
          <KeyRound size={16} aria-hidden /> {busy ? "Creating…" : "Create vault"}
        </button>
        {steps.length > 0 && <div className="sep" />}
        <StepList steps={steps} />
        <ErrorText error={error} />
      </section>
      <RestoreCard onRestored={onRestored} log={log} disabled={disabled} />
    </div>
  );
}

function RestoreCard({ onRestored, log, disabled }: { onRestored: (v: Vault, s: VaultSecrets) => void; log: Log; disabled: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return setError("choose a backup file");
    setBusy(true);
    setError(null);
    try {
      const secrets = await decryptBackup(await file.text(), password);
      const v = await restoreVault(secrets);
      setPassword("");
      log(`Vault restored from backup: ${v.account}`);
      onRestored(v, secrets);
    } catch (err) {
      setError(humanError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2 className="row"><Upload size={18} aria-hidden /> Restore from a backup</h2>
      <p className="muted small">Keys are decrypted in this browser and kept in memory only.</p>
      <form onSubmit={submit}>
        <div className="field">
          <span className="field-label">Backup file</span>
          <div className="file-field">
            <input id="restore-file" type="file" accept="application/json,.json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <label htmlFor="restore-file" className="btn btn-sm">
              <FileUp size={14} aria-hidden /> Choose backup file
            </label>
            <span className={`file-name${file ? " chosen" : ""}`} aria-live="polite">{file ? file.name : "No file chosen"}</span>
          </div>
        </div>
        <div className="field">
          <label htmlFor="restore-password">Password</label>
          <input id="restore-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="field">
          <button type="submit" disabled={busy || disabled || !file || !password}>{busy ? "Decrypting…" : "Restore"}</button>
        </div>
      </form>
      <ErrorText error={error} />
    </section>
  );
}

export function MigrateCard({ vault, payerXlm, onDone, log }: { vault: Vault; payerXlm: bigint | null; onDone: () => void; log: Log }) {
  const [amount, setAmount] = useState("1000");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tx, setTx] = useState<string | null>(null);
  const [walletOpen, setWalletOpen] = useState(false);
  const [wallet, setWallet] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const o = await migrate(vault, amount);
      setTx(o.hash);
      log(`Migrated ${amount} XLM from the old G account to the vault`, o.hash);
      onDone();
    } catch (err) {
      setError(humanError(err));
    } finally {
      setBusy(false);
    }
  }

  const max = payerXlm === null ? null : payerXlm - PAYER_HEADROOM_XLM * 10_000_000n;
  return (
    <section className="card" id={PROGRESS_TARGET.migrate} tabIndex={-1}>
      <h2>Migrate XLM into the vault</h2>
      <p className="muted small">
        A normal token transfer from the old account (here: the temporary fee-payer G account) to the vault.
        {max !== null && max > 0n && <> Up to {formatXlm(max)} XLM; {String(PAYER_HEADROOM_XLM)} XLM stay on the fee payer for fees and demo accounts.</>}
      </p>
      <form onSubmit={submit} className="row end">
        <div className="grow">
          <label htmlFor="migrate-amount">Amount (XLM)</label>
          <input id="migrate-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <button className="primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Migrate"}</button>
      </form>
      {tx && <p className="small ok-text">Migrated · <TxLink hash={tx} /></p>}
      <ErrorText error={error} />
      <div className="sep" />
      <h3>Migrate from my wallet (testnet)</h3>
      {walletOpen ? (
        <Suspense fallback={<p className="small muted">Loading wallet support…</p>}>
          <WalletMigrate vault={vault} onWallet={setWallet} onClose={() => setWalletOpen(false)} onDone={onDone} log={log} />
        </Suspense>
      ) : (
        <div className="row">
          <button onClick={() => setWalletOpen(true)}><Wallet size={16} aria-hidden /> Connect wallet</button>
          <span className="small muted">Optional. Browser extension on testnet; it only signs the transfer.</span>
        </div>
      )}
      <div className="sep" />
      <CompareCard vault={vault} wallet={wallet} />
    </section>
  );
}

export function CompareCard({ vault, wallet }: { vault: Vault; wallet: string | null }) {
  return (
    <div className="compare">
      <div className="old">
        <div className="row"><ShieldAlert size={16} className="bad-text" aria-hidden /> <strong>{wallet ? "Your wallet" : "Old account"}</strong></div>
        <div className="small"><AddressLink id={wallet ?? vault.payer.publicKey()} /></div>
        <ul className="small muted">
          <li>Ed25519 signature: quantum-vulnerable (Shor's algorithm)</li>
          <li>One key controls everything</li>
        </ul>
      </div>
      <div className="new">
        <div className="row"><ShieldCheck size={16} className="ok-text" aria-hidden /> <strong>Vault</strong></div>
        <div className="small"><AddressLink id={vault.account} /></div>
        <ul className="small muted">
          <li>Owner: ML-DSA-65 (NIST FIPS 204, post-quantum)</li>
          <li>Agents get only limited, revocable rights</li>
        </ul>
      </div>
    </div>
  );
}

export function BackupCard({ secrets, onDownloaded }: { secrets: () => VaultSecrets; onDownloaded: () => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== confirm) return setError("the passwords do not match");
    setBusy(true);
    setError(null);
    try {
      const s = secrets();
      const file = await encryptBackup(s, password);
      const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `halyard-testnet-vault-${s.account.slice(0, 8)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setPassword("");
      setConfirm("");
      setDone(true);
      onDownloaded();
    } catch (err) {
      setError(humanError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2 className="row"><Download size={18} aria-hidden /> Encrypted backup</h2>
      <p className="muted small">
        Holds the ML-DSA-65 seed, the testnet fee-payer key and the demo agent key, encrypted in this browser with your
        password (PBKDF2-SHA256, 600,000 iterations, AES-256-GCM). Lose the password and the backup is useless.
      </p>
      <form onSubmit={submit}>
        <div className="fields-2">
          <div>
            <label htmlFor="backup-password">Password (min. {MIN_PASSWORD_LENGTH} characters)</label>
            <input id="backup-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div>
            <label htmlFor="backup-confirm">Repeat password</label>
            <input id="backup-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <button type="submit" disabled={busy || !password}>{busy ? "Encrypting…" : "Download encrypted backup"}</button>
        </div>
      </form>
      {done && <p className="small ok-text">Backup downloaded. Keep the file and the password apart.</p>}
      <ErrorText error={error} />
    </section>
  );
}

/** Next to the migration card, under the backup: what to know before connecting a wallet (optional). */
export function WalletNoteCard() {
  return (
    <section className="card note-card" aria-labelledby="wallet-note-title">
      <h2 className="row" id="wallet-note-title"><Info size={18} aria-hidden /> Before you connect a wallet</h2>
      <ul className="small muted note-list">
        <li>
          <strong>Tested with Varial.</strong> On 21 December 2026 with the real extension on testnet: a migration into a new
          vault, and a signature rejected in the extension (nothing was sent). Fordefi, Klever and Bitget are offered but
          untested.
        </li>
        <li>
          <strong>A warning may appear.</strong> Varial's security scan (Blockaid) may flag this new site. We reported it to
          Blockaid as a false positive. Without a wallet you will not see this warning.
        </li>
        <li>
          <strong>Use a test wallet.</strong> A new wallet switched to Testnet, never one that holds real funds. The whole demo
          works without one, and Halyard never asks for a secret key or a recovery phrase.
        </li>
      </ul>
    </section>
  );
}
