// The Halyard panel (/app). Lazy-loaded: the Stellar SDK and ML-DSA live in this chunk only.
import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { formatXlm } from "../../../packages/client/src/index.ts";
import type { VaultSecrets } from "../lib/backup.ts";
import { config } from "../lib/config.ts";
import { humanError } from "../lib/errors.ts";
import { clearHandoff, waitingForPanel } from "../lib/handoff.ts";
import { panelProgress, PROGRESS_TARGET } from "../lib/progress.ts";
import { checkTestnet, payerBalance, type Health, type Step, type Vault } from "../lib/vault.ts";
import { AddressLink, Banner, StepList, TxLink } from "./ui.tsx";
import { AgentSection } from "./AgentSection.tsx";
import { Progress } from "./Progress.tsx";
import { BackupCard, MigrateCard, StartCard, WalletNoteCard } from "./VaultSetup.tsx";
import "./panel.css";

interface LogEntry {
  readonly at: string;
  readonly text: string;
  readonly tx?: string;
}

export default function Panel() {
  const [health, setHealth] = useState<Health | null>(null);
  const [vault, setVault] = useState<Vault | null>(waitingForPanel); // null, or the vault built on the landing page
  const [backedUp, setBackedUp] = useState(false);
  const [setupSteps, setSetupSteps] = useState<Step[]>([]);
  const [vaultXlm, setVaultXlm] = useState<bigint | null>(null);
  const [payerXlm, setPayerXlm] = useState<bigint | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [entries, setEntries] = useState<LogEntry[]>([]);
  // Progress indicator only: the vault object is mutated in place, so a tick re-renders the indicator.
  const [funded, setFunded] = useState(false);
  const [ran, setRan] = useState(vault !== null);
  const [, setTick] = useState(0);

  const log = useCallback((text: string, tx?: string) => {
    setEntries((xs) => [{ at: new Date().toLocaleTimeString(), text, tx }, ...xs].slice(0, 200));
  }, []);

  useEffect(() => {
    let live = true;
    checkTestnet().then((h) => live && setHealth(h));
    return () => {
      live = false;
    };
  }, []);

  useEffect(clearHandoff, []);

  // Keys are in memory only: warn before the tab forgets them.
  useEffect(() => {
    if (!vault) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [vault]);

  const refresh = useCallback(async () => {
    if (!vault) return;
    try {
      const [v, p] = await Promise.all([vault.client.balance(vault.account), payerBalance(vault)]);
      setVaultXlm(v);
      if (v > 0n) setFunded(true);
      setPayerXlm(p);
      setRefreshError(null);
    } catch (e) {
      setRefreshError(humanError(e));
    }
  }, [vault]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onAgentChange = useCallback(() => {
    setBackedUp(false);
    setTick((t) => t + 1);
    void refresh();
  }, [refresh]);
  const onRun = useCallback(() => setRan(true), []);

  const onVault = (v: Vault, steps: Step[]) => {
    setSetupSteps(steps);
    setVault(v);
    setBackedUp(false);
    setFunded(false);
    setRan(false);
  };
  const onRestored = (v: Vault, _s: VaultSecrets) => {
    setVault(v);
    setBackedUp(true);
    setFunded(false);
    setRan(false);
  };

  const progress = panelProgress({
    vault: vault !== null,
    funded,
    demo: vault?.demo != null,
    granted: vault?.agent != null,
    ruleActive: vault?.ruleId != null,
    ran,
  });
  const unreachable = health !== null && !health.ok;
  return (
    <div className="container panel">
    <div className="stack">
      <div className="panel-head">
        <p className="eyebrow">Live demo</p>
        <h1>Panel</h1>
        <span className="badge badge-testnet">Stellar testnet</span>
      </div>

      <Progress steps={progress} />

      {health === null && <p className="muted small">Checking the testnet…</p>}
      {unreachable && (
        <Banner kind="bad">
          <strong>Testnet data cannot be reached.</strong>{" "}
          {health.error ? humanError(new Error(health.error)) : `Missing on the ledger: ${health.missing.join(", ")}. The testnet may have been reset.`}{" "}
          The recorded proof runs stay in the repository under <code>docs/proof/</code>.
        </Banner>
      )}
      {health?.ok && (
        <p className="muted small">
          Testnet ledger {health.ledger}, protocol {health.protocol}. Shared contracts from the reference deployment: ML-DSA verifier{" "}
          <AddressLink id={config.mldsaVerifier} />, Ed25519 verifier <AddressLink id={config.ed25519Verifier} />, spending limit{" "}
          <AddressLink id={config.spendingLimitPolicy} />, allowlist <AddressLink id={config.allowlistPolicy} />.
        </p>
      )}

      <Banner kind={vault && !backedUp ? "warn" : "info"}>
        Keys live only in this tab's memory: nothing is stored or sent anywhere. <strong>Reloading, closing or leaving this page forgets them.</strong>{" "}
        {vault ? (backedUp ? "You have a backup; restore it to continue later." : "Download an encrypted backup below to come back later.") : "Restore an encrypted backup to continue with an existing vault."}
      </Banner>

      {!vault && <StartCard onVault={onVault} onRestored={onRestored} log={log} disabled={unreachable} />}

      {vault && (
        <>
          <section className="card" id={PROGRESS_TARGET.create} tabIndex={-1}>
            <div className="row">
              <h2>Your vault</h2>
              <button onClick={() => void refresh()} title="Refresh balances" aria-label="Refresh balances">
                <RefreshCw size={14} aria-hidden />
              </button>
            </div>
            <dl className="kv">
              <dt>Vault</dt>
              <dd><AddressLink id={vault.account} /> <span className="tag">owner: ML-DSA-65</span></dd>
              <dt>Vault balance</dt>
              <dd className="big">{vaultXlm === null ? "…" : `${formatXlm(vaultXlm)} XLM`}</dd>
              <dt>Fee payer (old G account)</dt>
              <dd><AddressLink id={vault.payer.publicKey()} /> · {payerXlm === null ? "…" : `${formatXlm(payerXlm)} XLM`}</dd>
            </dl>
            {refreshError && <p className="small bad-text">{refreshError}</p>}
            {setupSteps.length > 0 && (
              <details>
                <summary className="small muted">Setup transactions</summary>
                <StepList steps={setupSteps} />
              </details>
            )}
          </section>
          <div className="grid">
            <MigrateCard vault={vault} payerXlm={payerXlm} onDone={() => void refresh()} log={log} />
            <div className="col">
              <BackupCard secrets={() => vault.secrets()} onDownloaded={() => setBackedUp(true)} />
              <WalletNoteCard />
            </div>
          </div>
          <AgentSection vault={vault} log={log} onChange={onAgentChange} onRun={onRun} />
        </>
      )}

      {entries.length > 0 && (
        <section className="card">
          <h3>Activity</h3>
          <div className="log">
            {entries.map((e, i) => (
              <div key={i}>
                {e.at} · {e.text}
                {e.tx && <> · <TxLink hash={e.tx} /></>}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
    </div>
  );
}
