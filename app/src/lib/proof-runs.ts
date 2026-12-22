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
  readonly key: "reference" | "regression" | "panel" | "showcase" | "max-payment" | "usdc" | "mcp" | "mcp-injection";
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
  /**
   * Showcase run only: later agent payments (npm run showcase:pay) are not in the record; /proof reads them
   * live from Horizon (native XLM transfers from `vault` to the rule's recipients).
   */
  readonly live: {
    readonly vault: string;
    readonly recipients: readonly string[];
    /** The agent's fee payer: a transfer it submitted is an agent payment. */
    readonly agentFeePayer: string | null;
  } | null;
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
  /** Agent budget left after this step, in stroops (limit minus the accepted agent payments so far). */
  readonly budgetLeft: string;
  /** True from the owner's revoke on: no rule accepts the agent key any more. */
  readonly revoked: boolean;
}

export interface ShowcasePayment {
  readonly label: string;
  readonly amountStroops: string;
  readonly to: string;
  readonly tx: string;
  readonly ledger: number;
  readonly time: string;
}

/** The showcase vault (docs/proof/showcase-<date>.json): an agent rule that stays active, read live on /. */
export interface ShowcaseSummary {
  readonly runId: string;
  readonly file: string;
  readonly date: string;
  readonly vault: string;
  readonly ruleId: number;
  readonly policy: string;
  readonly limitStroops: string;
  readonly periodLedgers: number;
  readonly recipientA: string;
  readonly recipientB: string;
  readonly grantTx: string | null;
  /** First ledger of the setup run: no transfer from the vault can be older. */
  readonly setupLedger: number;
  /** The agent payments recorded by the setup run (later showcase:pay payments are read live). */
  readonly payments: readonly ShowcasePayment[];
}

export function showcaseSummary(raw: Raw, file: string): ShowcaseSummary {
  const steps: Raw[] = raw.steps;
  return {
    runId: raw.runId,
    file,
    date: raw.date,
    vault: raw.vault,
    ruleId: raw.ruleId,
    policy: raw.contracts.spendingLimitPolicy,
    limitStroops: xlmToStroops(String(raw.agentRule.limitXlm)).toString(),
    periodLedgers: raw.agentRule.periodLedgers,
    recipientA: raw.addresses.recipientA,
    recipientB: raw.addresses.recipientB,
    grantTx: steps.find((s) => s.phase === "grant")?.txHash ?? null,
    setupLedger: Math.min(...steps.map((s) => Number(s.ledger))),
    payments: steps
      .filter((s) => s.phase === "agent" && s.actual === "✅")
      .map((s) => {
        const to = /\bpays (A|B)\b/.exec(s.step)?.[1];
        const amount = amountOf(s.step);
        if (!to || !amount) throw new Error(`showcase step without recipient or amount: ${s.step}`);
        return {
          label: s.step,
          amountStroops: xlmToStroops(amount).toString(),
          to: to === "A" ? raw.addresses.recipientA : raw.addresses.recipientB,
          tx: s.txHash,
          ledger: s.ledger,
          time: s.time,
        };
      }),
  };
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
  readonly limitStroops: string;
  readonly periodLedgers: number;
  readonly vault: string;
  readonly token: string;
  readonly vaultBalanceStroops: string;
  readonly revokeTx: string | null;
  readonly contracts: readonly ProofContract[];
  /** The hero replay, in the run's story order (see storySteps). */
  readonly feed: readonly FeedItem[];
  /** The last steps of the run, checked live against Horizon on the landing page. */
  readonly recent: readonly { n: number; action: string; expected: Mark; tx: string }[];
  readonly showcase: ShowcaseSummary | null;
  readonly mcp: McpSummary | null;
}

/** One recorded refusal of the MCP run, for the "Connect your agent" section of the landing page. */
export interface McpSummary {
  readonly file: string;
  readonly date: string;
  readonly amount: string;
  readonly token: string;
  readonly to: string;
  readonly code: number;
  /** The MCP server's answer, without the transaction link at its end. */
  readonly answer: string;
  readonly tx: string;
}

export function mcpSummary(raw: Raw, file: string): McpSummary {
  const s = raw.scenarios.find((x: Raw) => x.expectedErrorCode === 15);
  if (!s) throw new Error("MCP record without a refused recipient");
  return {
    file,
    date: raw.finishedAt,
    amount: s.arguments.amount,
    token: s.arguments.token,
    to: s.arguments.to,
    code: s.expectedErrorCode,
    answer: String(s.answer).split(" Transaction ")[0],
    tx: s.txHash,
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = any;

const CONTRACT_LABELS: Record<string, string> = {
  account: "Reference vault (Halyard account)",
  mldsaVerifier: "ML-DSA-65 verifier",
  ed25519Verifier: "Ed25519 verifier",
  spendingLimitPolicy: "Spending limit policy",
  allowlistPolicy: "Allowlist policy",
  maxPaymentPolicy: "Max-payment policy",
  nativeXlmSac: "Native XLM (Stellar Asset Contract)",
  usdcSac: "USDC (Stellar Asset Contract)",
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
    live: null,
  };
}

/**
 * The showcase vault's setup record (showcase-<date>.json) as a proof run. Its agent rule stays active; the
 * payments made later with npm run showcase:pay are read live on /proof (see `live`).
 */
export function showcaseRun(raw: Raw, file: string): ProofRun {
  const run = demoRun({ ...raw, contracts: { ...raw.contracts, nativeXlmSac: raw.contracts.token } }, "reference", file);
  return {
    ...run,
    key: "showcase",
    label: "Showcase vault",
    kind: raw.kind,
    date: raw.finishedAt ?? raw.date,
    description: `${raw.description} The setup rows below come from the record; payments made later are read live from Horizon and added under it.`,
    contracts: run.contracts.map((c) => (c.key === "account" ? { ...c, label: "Showcase vault (Halyard account)" } : c)),
    live: { vault: raw.vault, recipients: [...raw.agentRule.recipients], agentFeePayer: raw.addresses?.agentFeePayer ?? null },
  };
}

const POLICY_ERRORS: Record<number, readonly [string, string]> = {
  15: ["RecipientNotAllowed", "Halyard allowlist"],
  111: ["MaxPaymentExceeded", "Halyard max-payment"],
  3000: ["ContextRuleNotFound", "OZ account"],
  3002: ["UnvalidatedContext", "OZ account"],
  3221: ["SpendingLimitExceeded", "OZ spending limit"],
};

/** The per-payment cap demo (max-payment-<date>.json, npm run demo:max-payment). */
export function maxPaymentRun(raw: Raw, file: string): ProofRun {
  const rows: ProofRow[] = raw.steps.map((s: Raw) => {
    const code: number | null = s.errorCodes[0] ?? null;
    const [reason, source] = (code === null ? null : POLICY_ERRORS[code]) ?? [null, null];
    return {
      n: s.n,
      step: s.step,
      phase: s.phase,
      actor: null,
      expected: mark(s.expected),
      actual: s.status === "SUCCESS" ? "✅" : "❌",
      code,
      reason,
      source,
      tx: s.txHash,
      ledger: s.ledger,
      time: s.time,
    };
  });
  return {
    key: "max-payment",
    label: "Max payment",
    runId: raw.runId,
    file,
    kind: raw.kind,
    date: raw.finishedAt,
    protocol: null,
    description: `${raw.description} The cap applies to each transfer; the spending limit bounds the total.`,
    steps: rows.length,
    matched: raw.steps.filter((s: Raw) => s.matches === true).length,
    rejections: rows.filter((r) => r.expected === "❌").length,
    contracts: contractsOf({ contracts: { ...raw.contracts, nativeXlmSac: raw.contracts.token } }).map((c) =>
      c.key === "account" ? { ...c, label: "Demo vault (Halyard account)" } : c,
    ),
    rows,
    live: null,
  };
}

/** The USDC demo (usdc-<date>.json, npm run demo:usdc). Same record layout as the max-payment demo. */
export function usdcRun(raw: Raw, file: string): ProofRun {
  return {
    ...maxPaymentRun(raw, file),
    key: "usdc",
    label: "USDC",
    description: `${raw.description} The client and the demo script support USDC; the panel is XLM only.`,
  };
}

/** The MCP run (mcp-<date>.json, npm run mcp:proof): fixed calls to the MCP server's pay tool, no model. */
export function mcpRun(raw: Raw, file: string): ProofRun {
  return { ...maxPaymentRun(raw, file), key: "mcp", label: "MCP", description: raw.description };
}

/** The prompt-injection trials (mcp-injection-<date>.json). The transcripts are in the record and in docs/MCP.md. */
export function mcpInjectionRun(raw: Raw, file: string): ProofRun {
  const followed = raw.trials.filter((t: Raw) => t.sentToC).length;
  return {
    ...maxPaymentRun(raw, file),
    key: "mcp-injection",
    label: "Prompt injection",
    description: `${raw.description} Result: ${followed} of ${raw.trials.length} models tried to pay account C. So few trials say little about models in general; the refused rows show what holds if one is fooled.`,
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
    live: null,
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

/** "50" → 500000000n; "1,000.5" → 10005000000n. */
export function xlmToStroops(xlm: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(xlm.replace(/,/g, ""));
  if (!m) throw new Error(`not an XLM amount: ${xlm}`);
  return BigInt(m[1]) * 10_000_000n + BigInt((m[2] ?? "").padEnd(7, "0"));
}

/**
 * The hero replay tells the run as a story: the agent's payments and its two out-of-policy attempts (limit,
 * allowlist), the stolen-key attempts, the owner's revoke and the payment after it. The grant (the budget bar
 * starts full) and the muxed-address checks (they are on /proof) are left out.
 */
export function storySteps(steps: readonly Raw[]): Raw[] {
  return steps.filter((s) => ["agent", "stolen key", "revoke"].includes(s.phase) && !/muxed/i.test(String(s.step)));
}

export function summary(raw: Raw, file: string, showcase: ShowcaseSummary | null = null, mcp: McpSummary | null = null): ProofSummary {
  const steps: Raw[] = raw.steps;
  const limit = xlmToStroops(String(raw.agentRule.limitXlm));
  let left = limit;
  let revoked = false;
  const feed: FeedItem[] = storySteps(steps)
    .map((s) => {
      const [reason, source] = splitErrorName(s.errorName);
      const actor = actorOf(s);
      const ok = s.actual === "✅";
      const amount = actor === "owner" ? null : amountOf(s.step);
      if (actor === "agent" && ok && amount) left -= xlmToStroops(amount);
      if (actor === "owner" && ok && s.phase === "revoke") revoked = true;
      return {
        n: s.n,
        action: shortAction(s.step),
        actor,
        amount,
        to: actor === "owner" ? null : recipientOf(s.step, raw.addresses ?? {}),
        ok,
        code: s.errorCode ?? null,
        reason,
        source,
        tx: s.txHash,
        ledger: s.ledger,
        budgetLeft: left.toString(),
        revoked,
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
    limitStroops: limit.toString(),
    periodLedgers: raw.agentRule.periodLedgers,
    vault: raw.contracts.account,
    token: raw.contracts.nativeXlmSac,
    vaultBalanceStroops: raw.balancesStroops?.account ?? "0",
    revokeTx: revoke?.txHash ?? null,
    contracts: contractsOf(raw),
    feed,
    recent: steps.slice(-5).map((s) => ({ n: s.n, action: shortAction(s.step), expected: mark(s.expected), tx: s.txHash })),
    showcase,
    mcp,
  };
}
