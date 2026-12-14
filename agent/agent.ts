// Halyard demo agent: a small rule-based payer (no LLM).
//
// It holds an Ed25519 key that the Halyard account's owner registered on an agent rule,
// and a separate G account that pays its transaction fees. It works through a queue of
// payment tasks with fixed rules:
//
//   1. Before each payment it reads the rule's remaining budget and logs it.
//   2. It signs the transfer with the agent key and simulates it in enforcing mode.
//   3. If the account accepts it, the transfer is sent.
//   4. If the account rejects it, the agent does not retry or try another recipient.
//      In proof mode (the default for the demo) it still submits the signed transfer, so
//      the rejection is recorded on-chain with a tx hash; otherwise it skips the task.
//
// The agent is not trusted to respect the limits: steps 1–3 are only for its own logs.
// The spending limit and the recipient allowlist are enforced by the account on-chain.
import { Keypair, type xdr } from "@stellar/stellar-sdk";
import {
  SimulationError,
  agentSigner,
  formatXlm,
  type DigestSigner,
  type ForcedOutcome,
  type HalyardClient,
  type TxOutcome,
} from "../packages/client/src/index.ts";

export interface PaymentTask {
  readonly label: string;
  readonly to: string;
  readonly amount: bigint;
}

export interface PaymentResult {
  readonly task: PaymentTask;
  /** "sent" = accepted by simulation and submitted; "rejected-onchain" = rejected and submitted anyway in proof mode. */
  readonly mode: "sent" | "rejected-onchain" | "skipped";
  readonly outcome: TxOutcome | null;
  readonly simulationCodes: number[];
  readonly remainingBefore: bigint | null;
}

export interface DemoAgentOptions {
  readonly client: HalyardClient;
  /** Ed25519 key registered on the agent rule. */
  readonly agentKey: Keypair;
  /** G account that pays the agent's fees. */
  readonly feePayer: Keypair;
  readonly ruleId: number;
  /** Submit rejected transfers anyway, to prove the rejection on-chain. */
  readonly proofMode?: boolean;
  readonly log?: (msg: string) => void;
}

/** The smallest transfer (1 stroop) to the first allowlisted recipient, used as a resource probe. */
const PROBE_AMOUNT = 1n;

export class DemoAgent {
  private readonly client: HalyardClient;
  private readonly signer: DigestSigner;
  private readonly feePayer: Keypair;
  private readonly ruleId: number;
  private readonly proofMode: boolean;
  private readonly log: (msg: string) => void;
  /** Last successful probe; reused when no allowed transfer exists any more (e.g. after revocation). */
  private probe: xdr.SorobanTransactionData | null = null;
  private probeRecipient: string | null = null;

  constructor(o: DemoAgentOptions) {
    this.client = o.client;
    this.signer = agentSigner(o.agentKey);
    this.feePayer = o.feePayer;
    this.ruleId = o.ruleId;
    this.proofMode = o.proofMode ?? true;
    this.log = o.log ?? ((m) => console.log(`[agent] ${m}`));
  }

  /** Reads the allowlist once so probes can target an allowed recipient. */
  async init(): Promise<void> {
    const list = await this.client.allowlist(this.ruleId);
    this.probeRecipient = list.recipients[0] ?? null;
    await this.refreshProbe();
  }

  async pay(task: PaymentTask): Promise<PaymentResult> {
    const remainingBefore = await this.remaining();
    this.log(`${task.label}: ${formatXlm(task.amount)} XLM, remaining budget ${remainingBefore === null ? "n/a (no agent rule)" : `${formatXlm(remainingBefore)} XLM`}`);
    try {
      const outcome = await this.client.agentTransfer(this.signer, this.feePayer, this.ruleId, task.to, task.amount);
      return { task, mode: "sent", outcome, simulationCodes: [], remainingBefore };
    } catch (e) {
      if (!(e instanceof SimulationError)) throw e;
      this.log(`${task.label}: account rejected it in simulation (codes ${e.contractCodes.join(",") || "none"})`);
      if (!this.proofMode) return { task, mode: "skipped", outcome: null, simulationCodes: e.contractCodes, remainingBefore };
      await this.refreshProbe();
      if (!this.probe) throw new Error("no probe available for an on-chain rejection");
      const forced: ForcedOutcome = await this.client.agentTransferForced(this.signer, this.feePayer, this.ruleId, task.to, task.amount, this.probe);
      return { task, mode: "rejected-onchain", outcome: forced.outcome, simulationCodes: forced.simulationCodes, remainingBefore };
    }
  }

  private async remaining(): Promise<bigint | null> {
    try {
      return (await this.client.budget(this.ruleId)).remaining;
    } catch (e) {
      if (e instanceof SimulationError) return null; // policy uninstalled with the rule
      throw e;
    }
  }

  private async refreshProbe(): Promise<void> {
    if (!this.probeRecipient) return;
    try {
      this.probe = await this.client.probeAgentTransfer(this.signer, this.feePayer.publicKey(), this.ruleId, this.probeRecipient, PROBE_AMOUNT);
    } catch (e) {
      if (!(e instanceof SimulationError)) throw e;
      // No allowed transfer right now (rule removed or budget used up): keep the last probe.
    }
  }
}
