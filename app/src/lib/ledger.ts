// Time ↔ ledger conversion. Testnet closes a ledger every 5 s
// (measured on day 2, docs/SPIKE.md section 8: 120 ledgers ≈ 10 minutes).
export const SECONDS_PER_LEDGER = 5;
/** u32 period_ledgers in the spending limit policy. */
const MAX_LEDGERS = 0xffff_ffff;

/** Minutes typed by the user → ledgers for period_ledgers (rounded up, at least 1). */
export function minutesToLedgers(minutes: number): number {
  if (!Number.isFinite(minutes) || minutes <= 0) throw new RangeError("the window must be a positive number of minutes");
  const ledgers = Math.ceil((minutes * 60) / SECONDS_PER_LEDGER);
  if (ledgers > MAX_LEDGERS) throw new RangeError("the window is too long");
  return Math.max(1, ledgers);
}

/** Approximate seconds for a number of ledgers. */
export function ledgersToSeconds(ledgers: number): number {
  return ledgers * SECONDS_PER_LEDGER;
}

/** "9 min 35 s", "45 s". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m === 0) return `${r} s`;
  return r === 0 ? `${m} min` : `${m} min ${r} s`;
}
