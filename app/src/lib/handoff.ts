// Hands the vault of the landing page's "Try to rob this vault" flow to the panel, inside this tab's memory only.
import type { Vault } from "./vault.ts";

let waiting: Vault | null = null;

export function giveToPanel(v: Vault): void {
  waiting = v;
}

/** The vault waiting for the panel, if any. The panel clears it once it is mounted. */
export function waitingForPanel(): Vault | null {
  return waiting;
}

export function clearHandoff(): void {
  waiting = null;
}
