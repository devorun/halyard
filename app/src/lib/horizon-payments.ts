// Live read for the /proof Showcase tab with plain fetch (no Stellar SDK): the native XLM transfers a vault
// sent to a G account, from Horizon's payments of that account. Horizon lists a Soroban SAC transfer as an
// invoke_host_function operation with `asset_balance_changes`; unlike the RPC's event store (about a week,
// see transfersFrom in live.ts) it keeps the history, so payments made long before the visit still show.
// Kept out of live.ts so the landing chunk does not grow.
import { xlmToStroops } from "./proof-runs.ts";

export interface VaultTransfer {
  /** The G account that submitted the transaction (its fee payer). */
  readonly source: string;
  readonly to: string;
  readonly amount: bigint;
  readonly tx: string;
  readonly ledger: number;
  readonly closedAt: string;
}

interface HorizonPayment {
  readonly type: string;
  readonly source_account: string;
  readonly transaction_hash: string;
  readonly transaction_successful: boolean;
  readonly created_at: string;
  readonly asset_balance_changes?: readonly { asset_type: string; type: string; from?: string; to?: string; amount: string }[];
  readonly transaction?: { readonly ledger: number; readonly successful: boolean };
}

/** The successful native transfers from `from` to `to` in one page of /accounts/{to}/payments?join=transactions. */
export function transfersInPayments(records: readonly HorizonPayment[], from: string, to: string): VaultTransfer[] {
  const out: VaultTransfer[] = [];
  for (const p of records) {
    if (p.type !== "invoke_host_function" || !p.transaction_successful || !p.transaction?.successful) continue;
    for (const c of p.asset_balance_changes ?? []) {
      if (c.asset_type !== "native" || c.type !== "transfer" || c.from !== from || c.to !== to) continue;
      out.push({ source: p.source_account, to, amount: xlmToStroops(c.amount), tx: p.transaction_hash, ledger: p.transaction.ledger, closedAt: p.created_at });
    }
  }
  return out;
}

/** Native XLM sent from the contract `from` to each of `recipients` (G accounts), oldest first, newest 200 per recipient. */
export async function vaultTransfers(horizonUrl: string, from: string, recipients: readonly string[], signal?: AbortSignal): Promise<VaultTransfer[]> {
  const pages = await Promise.all(
    recipients.map(async (to) => {
      const res = await fetch(`${horizonUrl}/accounts/${to}/payments?order=desc&limit=200&join=transactions`, { signal });
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`Horizon: HTTP ${res.status}`);
      const j = (await res.json()) as { _embedded?: { records?: HorizonPayment[] } };
      return transfersInPayments(j._embedded?.records ?? [], from, to);
    }),
  );
  return pages.flat().sort((a, b) => a.ledger - b.ledger || a.tx.localeCompare(b.tx));
}
