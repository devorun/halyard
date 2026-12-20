// The five steps of the panel demo, derived from state the panel already has. Pure: no React, no SDK.

export type ProgressKey = "create" | "migrate" | "grant" | "run" | "revoke";

/** Element ids of the cards the progress indicator scrolls to. */
export const PROGRESS_TARGET = {
  create: "step-create",
  migrate: "step-migrate",
  demo: "step-demo",
  grant: "step-grant",
  run: "step-run",
  revoke: "step-revoke",
} as const;

export interface ProgressInput {
  /** A vault exists in this tab (created or restored). */
  readonly vault: boolean;
  /** The vault has held XLM since it was opened here. */
  readonly funded: boolean;
  /** The demo agent and its recipients exist. */
  readonly demo: boolean;
  /** An agent rule was granted (the agent object exists). */
  readonly granted: boolean;
  /** The granted rule is still active. */
  readonly ruleActive: boolean;
  /** At least one agent payment was attempted in this tab. */
  readonly ran: boolean;
}

export interface ProgressStep {
  readonly key: ProgressKey;
  readonly n: number;
  readonly label: string;
  readonly done: boolean;
  /** The first step that is not done yet. */
  readonly current: boolean;
  /** Id of the card to scroll to, or null while that card is not on the page. */
  readonly target: string | null;
}

export function panelProgress(i: ProgressInput): ProgressStep[] {
  const steps: Omit<ProgressStep, "current" | "n">[] = [
    { key: "create", label: "Create vault", done: i.vault, target: PROGRESS_TARGET.create },
    { key: "migrate", label: "Migrate", done: i.vault && i.funded, target: i.vault ? PROGRESS_TARGET.migrate : null },
    {
      key: "grant",
      label: "Grant agent",
      done: i.vault && i.granted,
      target: !i.vault ? null : i.demo ? PROGRESS_TARGET.grant : PROGRESS_TARGET.demo,
    },
    { key: "run", label: "Run agent", done: i.vault && i.granted && i.ran, target: i.vault && i.granted ? PROGRESS_TARGET.run : null },
    {
      key: "revoke",
      label: "Revoke",
      done: i.vault && i.granted && !i.ruleActive,
      target: i.vault && i.demo ? PROGRESS_TARGET.revoke : null,
    },
  ];
  const next = steps.findIndex((s) => !s.done);
  return steps.map((s, k) => ({ ...s, n: k + 1, current: k === next }));
}
