// Turns the proof records in docs/proof/ into the small data the site shows. Runs at build time inside the
// Vite plugin (app/vite.config.ts), so the landing page ships only a summary and /proof only the rows; no
// Stellar SDK is involved. Pure functions, no imports.

export type Mark = "✅" | "❌";

export interface ProofRow {
  readonly n: number;
  readonly step: string;
  readonly phase: string | null;
  readonly actor: string | null;
  readonly expected: Mark;
  /** null when the record lists only the expected result (panel e2e record). */
  readonly actual: Mark | null;
  readonly code: number | null;
  readonly reason: string | null;
  readonly source: string | null;
  readonly tx: string;
  readonly ledger: number;
  readonly time: string;
}

export interface ProofContract {
  readonly key: string;
  readonly label: string;
  readonly id: string;
}

export interface ProofRun {
  readonly key: "reference" | "regression" | "panel";
  readonly label: string;
  readonly runId: string;
  readonly file: string;
  readonly kind: string;
  readonly date: string;
  readonly protocol: number | null;
  readonly description: string;
  readonly steps: number;
  readonly matched: number | null;
  readonly rejections: number;
  readonly contracts: readonly ProofContract[];
  readonly rows: readonly ProofRow[];
}

export interface FeedItem {
  readonly n: number;
  readonly action: string;
  readonly actor: "agent" | "attacker" | "owner";
  readonly amount: string | null;
  readonly to: string | null;
  readonly ok: boolean;
  readonly code: number | null;
  readonly reason: string | null;
  readonly source: string | null;
  readonly tx: string;
  readonly ledger: number;
}

export interface ProofSummary {
  readonly runId: string;
  readonly file: string;
  readonly finishedAt: string;
  readonly protocol: number;
  readonly steps: number;
  readonly matched: number;
  readonly rejections: number;
  readonly limitXlm: string;
  readonly periodLedgers: number;
  readonly vault: string;
  readonly token: string;
  readonly vaultBalanceStroops: string;
  readonly revokeTx: string | null;
  readonly contracts: readonly ProofContract[];
  readonly feed: readonly FeedItem[];
  /** The last steps of the run, checked live against Horizon on the landing page. */
  readonly recent: readonly { n: number; action: string; expected: Mark; tx: string }[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = any;

const CONTRACT_LABELS: Record<string, string> = {
  account: "Reference vault (Halyard account)",
  mldsaVerifier: "ML-DSA-65 verifier",
  ed25519Verifier: "Ed25519 verifier",
  spendingLimitPolicy: "Spending limit policy",
  allowlistPolicy: "Allowlist policy",
  nativeXlmSac: "Native XLM (Stellar Asset Contract)",
  recipientB: "Recipient B (contract)",
};

/** "SpendingLimitExceeded (OZ spending limit)" → ["SpendingLimitExceeded", "OZ spending limit"]. */
export function splitErrorName(name: string | null | undefined): [string | null, string | null] {
  if (!name) return [null, null];
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(name);
  return m ? [m[1], m[2]] : [name, null];
}

/** Removes parenthetical notes: "Stolen key: whole balance (955 XLM) to A" → "Stolen key: whole balance to A". */
export function shortAction(step: string): string {
  return step.replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").replace(/\s+,/g, ",").trim();
}

function mark(v: unknown): Mark {
  if (v === "✅" || v === "❌") return v;
  throw new Error(`proof record: unexpected result ${String(v)}`);
}

function contractsOf(raw: Raw): ProofContract[] {
  const c = raw.contracts ?? {};
  return Object.keys(CONTRACT_LABELS)
    .filter((k) => typeof c[k] === "string")
    .map((k) => ({ key: k, label: CONTRACT_LABELS[k], id: c[k] as string }));
}

/** A demo run record (latest.json, <run id>.json, regression-<run id>.json). */
export function demoRun(raw: Raw, key: "reference" | "regression", file: string): ProofRun {
  const rows: ProofRow[] = raw.steps.map((s: Raw) => {
    const [reason, source] = splitErrorName(s.errorName);
    return {
      n: s.n,
      step: s.step,
      phase: s.phase ?? null,
      actor: s.actor ?? null,
      expected: mark(s.expected),
      actual: mark(s.actual),
      code: s.errorCode ?? null,
      reason,
      source,
      tx: s.txHash,
      ledger: s.ledger,
      time: s.time,
    };
  });
  return {
    key,
    label: key === "reference" ? "Reference run" : "Regression run",
    runId: raw.runId,
    file,
    kind: key === "reference" ? "npm run demo: full deploy and scenario" : "npm run demo -- --regression",
    date: raw.finishedAt ?? raw.startedAt,
    protocol: raw.protocolVersion ?? null,
    description:
      key === "reference"
        ? "Deploys every contract with new keys, migrates XLM into a vault owned by an ML-DSA-65 key, grants a limited agent rule, runs the agent and a stolen-key attacker, then revokes. Each row is a real testnet transaction; rejected rows failed on-chain with the listed contract error."
        : "The same scenario run again after the client refactor, to check that nothing changed. Written to its own file; the reference run stays the source of the site's contract IDs.",
    steps: raw.summary.steps,
    matched: raw.summary.matched,
    rejections: raw.summary.expectedRejections,
    contracts: contractsOf(raw),
    rows,
  };
}

/** The manual panel end-to-end record (panel-e2e-<date>.json). */
export function panelRun(raw: Raw, file: string): ProofRun {
  const names: Record<string, string> = raw.errorCodes ?? {};
  const rows: ProofRow[] = raw.steps.map((s: Raw) => {
    const code: number | null = s.expectedErrorCode ?? null;
    const [reason, source] = splitErrorName(code === null ? null : (names[String(code)] ?? "").split(":")[0]);
    return {
      n: s.n,
      step: s.step,
      phase: null,
      actor: null,
      expected: mark(s.expected),
      actual: null,
      code,
      reason,
      source,
      tx: s.txHash,
      ledger: s.ledger,
      time: s.time,
    };
  });
  return {
    key: "panel",
    label: "Panel e2e run",
    runId: raw.runId,
    file,
    kind: raw.kind,
    date: raw.date,
    protocol: null,
    description: `${raw.description} The record lists the expected result of each step; npm run proof:verify checks it against Horizon and the RPC.`,
    steps: rows.length,
    matched: null,
    rejections: rows.filter((r) => r.expected === "❌").length,
    contracts: [{ key: "vault", label: "Panel vault (Halyard account)", id: raw.vault }],
    rows,
  };
}

function actorOf(s: Raw): "agent" | "attacker" | "owner" {
  const a = String(s.actor ?? "");
  if (a.startsWith("attacker")) return "attacker";
  if (a.startsWith("owner")) return "owner";
  return "agent";
}

/** Which address a step pays, from the step text and the run's address book. */
export function recipientOf(step: string, addresses: Record<string, string>): string | null {
  if (/attacker/i.test(step)) return addresses.attacker ?? null;
  if (/muxed M/.test(step)) return addresses.recipientAMuxed ?? null;
  if (/muxed W/.test(step)) return addresses.recipientBMuxed ?? null;
  const m = /\b(?:pays|to) (A|B|C)\b/.exec(step) ?? /\b(A|B|C)'s\b/.exec(step);
  return m ? (addresses[`recipient${m[1]}`] ?? null) : null;
}

/** "Agent pays A 20 XLM" → "20"; "(955 XLM)" → "955". */
export function amountOf(step: string): string | null {
  const m = /([\d,]+(?:\.\d+)?) XLM/.exec(step.replace(/\d+ XLM \/ \d+ ledgers/, ""));
  return m ? m[1] : null;
}

export function summary(raw: Raw, file: string): ProofSummary {
  const steps: Raw[] = raw.steps;
  const feed: FeedItem[] = steps
    .filter((s) => ["grant", "agent", "stolen key", "revoke"].includes(s.phase))
    .map((s) => {
      const [reason, source] = splitErrorName(s.errorName);
      const actor = actorOf(s);
      return {
        n: s.n,
        action: shortAction(s.step),
        actor,
        amount: actor === "owner" ? null : amountOf(s.step),
        to: actor === "owner" ? null : recipientOf(s.step, raw.addresses ?? {}),
        ok: s.actual === "✅",
        code: s.errorCode ?? null,
        reason,
        source,
        tx: s.txHash,
        ledger: s.ledger,
      };
    });
  const revoke = steps.find((s) => s.phase === "revoke" && actorOf(s) === "owner");
  return {
    runId: raw.runId,
    file,
    finishedAt: raw.finishedAt,
    protocol: raw.protocolVersion,
    steps: raw.summary.steps,
    matched: raw.summary.matched,
    rejections: raw.summary.expectedRejections,
    limitXlm: raw.agentRule.limitXlm,
    periodLedgers: raw.agentRule.periodLedgers,
    vault: raw.contracts.account,
    token: raw.contracts.nativeXlmSac,
    vaultBalanceStroops: raw.balancesStroops?.account ?? "0",
    revokeTx: revoke?.txHash ?? null,
    contracts: contractsOf(raw),
    feed,
    recent: steps.slice(-5).map((s) => ({ n: s.n, action: shortAction(s.step), expected: mark(s.expected), tx: s.txHash })),
  };
}
