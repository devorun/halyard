// Right side of the hero. Before the click: a picture of the vault and the rules of the attempt. After it: the flow
// itself (rob/RobVault.tsx), which is a separate chunk because it needs the Stellar SDK. Nothing here creates a key,
// calls the faucet or sends anything until the button is pressed.
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyRound, ListChecks, LoaderCircle, Wallet } from "lucide-react";
import type { FeedItem } from "../lib/proof-runs.ts";
import { VaultDoor } from "./VaultDoor.tsx";
import { RecordedRun } from "./RecordedRun.tsx";

type Flow = typeof import("../rob/RobVault.tsx");
export type RobView =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "load-failed" }
  | { readonly kind: "on"; readonly flow: Flow; readonly session: ReturnType<Flow["openSession"]> };

/** One click = one setup: further clicks while it loads or runs do nothing. */
export function useRob() {
  const [view, setView] = useState<RobView>({ kind: "idle" });
  const started = useRef(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const start = useCallback(() => {
    if (started.current) return;
    started.current = true;
    setView({ kind: "loading" });
    import("../rob/RobVault.tsx").then(
      // Nothing starts if the visitor left the page while this loaded.
      (flow) => here.current && setView({ kind: "on", flow, session: flow.openSession() }),
      () => {
        started.current = false;
        setView({ kind: "load-failed" });
      },
    );
  }, []);
  return { view, start };
}

/** The recorded stolen-key payment to an address that was not approved (error 15), shown when a live one is not possible. */
export function recordedTheft(feed: readonly FeedItem[]): FeedItem | null {
  return feed.find((f) => f.actor === "attacker" && !f.ok && f.code === 15) ?? null;
}

export function RobStage({ view, start, recorded, recordedAt }: { view: RobView; start: () => void; recorded: FeedItem | null; recordedAt: string }) {
  if (view.kind === "on") {
    const Flow = view.flow.RobVault;
    return <Flow session={view.session} recorded={recorded} recordedAt={recordedAt} />;
  }
  if (view.kind === "loading") {
    return (
      <div className="rob rob-wait card">
        <p className="loading" role="status"><LoaderCircle className="spin" size={16} aria-hidden /> Loading the vault builder…</p>
      </div>
    );
  }
  if (view.kind === "load-failed") {
    return (
      <div className="rob card">
        <div role="alert">
          <h2 className="rob-title">The page could not load the vault builder.</h2>
          <p className="muted">Nothing was created. Check your connection and try again.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={start}>Try again</button>
        {recorded && <RecordedRun item={recorded} at={recordedAt} />}
      </div>
    );
  }
  return (
    <div className="target">
      <VaultDoor state="idle" className="target-door" />
      <ul className="target-facts">
        <li><Wallet size={16} aria-hidden /> <span><strong>Inside:</strong> 1,000 test XLM</span></li>
        <li><ListChecks size={16} aria-hidden /> <span><strong>Rule:</strong> two approved addresses, 50 XLM a day</span></li>
        <li className="you"><KeyRound size={16} aria-hidden /> <span><strong>You hold:</strong> the agent’s real key</span></li>
      </ul>
    </div>
  );
}
