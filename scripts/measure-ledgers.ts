// Measures testnet ledger close times through Stellar RPC `getLedgers`.
//
// Usage: node scripts/measure-ledgers.ts [ledgerCount] [targetSeconds]
//   ledgerCount   intervals to measure, default 100 (reads ledgerCount + 1 ledgers)
//   targetSeconds window to convert into ledgers, default 600 (10 minutes)
//
// Read-only: no keys, no transactions. RPC URL: STELLAR_RPC_URL or the public testnet RPC.
// `ledgerCloseTime` is the ledger header's close time in whole seconds, so single
// intervals have 1 s resolution; the average over many ledgers is much finer.

const RPC_URL = process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
const PAGE = 10; // each ledger carries its full metadata (~0.4 MB), keep pages small

type Ledger = { sequence: number; ledgerCloseTime: string };
type GetLedgers = {
  ledgers: Ledger[];
  latestLedger: number;
  latestLedgerCloseTime: number;
  oldestLedger: number;
  oldestLedgerCloseTime: number;
};

async function rpc<T>(method: string, params?: unknown): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error || !body.result) throw new Error(`${method}: ${body.error?.message ?? "no result"}`);
  return body.result;
}

const count = Number(process.argv[2] ?? 100);
const targetSeconds = Number(process.argv[3] ?? 600);
if (!Number.isInteger(count) || count < 2) throw new Error("ledgerCount must be an integer >= 2");

const latest = await rpc<{ sequence: number }>("getLatestLedger");
const start = latest.sequence - count;
const ledgers: Ledger[] = [];
let page: GetLedgers | undefined;
for (let seq = start; seq <= latest.sequence; seq += PAGE) {
  const limit = Math.min(PAGE, latest.sequence - seq + 1);
  page = await rpc<GetLedgers>("getLedgers", { startLedger: seq, pagination: { limit } });
  ledgers.push(...page.ledgers.map((l) => ({ sequence: l.sequence, ledgerCloseTime: l.ledgerCloseTime })));
}
ledgers.sort((a, b) => a.sequence - b.sequence);
for (let i = 1; i < ledgers.length; i++) {
  if (ledgers[i].sequence !== ledgers[i - 1].sequence + 1) throw new Error(`gap after ledger ${ledgers[i - 1].sequence}`);
}

const times = ledgers.map((l) => Number(l.ledgerCloseTime));
const deltas = times.slice(1).map((t, i) => t - times[i]);
const first = ledgers[0];
const last = ledgers[ledgers.length - 1];
const avg = (times[times.length - 1] - times[0]) / deltas.length;
const histogram: Record<string, number> = {};
for (const d of deltas) histogram[`${d}s`] = (histogram[`${d}s`] ?? 0) + 1;

// Long-run check over the RPC's whole retention window (from the last page's metadata).
const retention = page
  ? (page.latestLedgerCloseTime - page.oldestLedgerCloseTime) / (page.latestLedger - page.oldestLedger)
  : NaN;

const result = {
  rpc: RPC_URL,
  measuredAt: new Date().toISOString(),
  ledgers: { first: first.sequence, last: last.sequence, intervals: deltas.length },
  closeTimeUtc: {
    first: new Date(Number(first.ledgerCloseTime) * 1000).toISOString(),
    last: new Date(Number(last.ledgerCloseTime) * 1000).toISOString(),
  },
  resolution: "1 s (ledgerCloseTime is whole seconds)",
  averageSeconds: Number(avg.toFixed(3)),
  minSeconds: Math.min(...deltas),
  maxSeconds: Math.max(...deltas),
  histogram,
  retentionWindow: page
    ? { oldest: page.oldestLedger, latest: page.latestLedger, averageSeconds: Number(retention.toFixed(4)) }
    : null,
  targetSeconds,
  ledgersForTarget: Math.round(targetSeconds / avg),
};
console.log(JSON.stringify(result, null, 2));
