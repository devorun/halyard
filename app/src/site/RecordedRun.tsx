// A real refused transaction from docs/proof/, clearly marked as recorded. Shown when the live attempt cannot run.
import type { FeedItem } from "../lib/proof-runs.ts";
import { runDate } from "./TxFeed.tsx";
import { TxHash } from "./ui.tsx";

export function RecordedRun({ item, at }: { item: FeedItem; at: string }) {
  return (
    <aside className="recorded" aria-label="Recorded run, not yours">
      <p className="recorded-head">
        <span className="badge">Recorded run, not yours</span> <time dateTime={at} className="muted small">{runDate(at)[1]}</time>
      </p>
      <p>
        A stolen agent key tried to send {item.amount} XLM to an address that was not approved. The vault refused it.
      </p>
      <p className="small muted">
        Error {item.code} {item.reason} · <TxHash hash={item.tx} copy={false} />
      </p>
    </aside>
  );
}
