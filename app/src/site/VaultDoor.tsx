// The vault door: the hero's picture and the status light of the "Try to rob this vault" flow. Six bolts, one per
// setup stage; they close as the stages finish. Decorative: every state it shows is also written as text next to it.
import { SYMBOL_PATHS } from "../brand/symbol.ts";

export type DoorState = "idle" | "building" | "ready" | "attacking" | "blocked" | "paid" | "stopped";

export const DOOR_BOLTS = 6;
const TICKS = Array.from({ length: 48 }, (_, i) => i * 7.5);
const BOLTS = Array.from({ length: DOOR_BOLTS }, (_, i) => i * 60);

export function VaultDoor({ state, bolts = DOOR_BOLTS, className = "" }: { state: DoorState; bolts?: number; className?: string }) {
  return (
    <svg className={`door ${className}`} data-state={state} viewBox="0 0 240 240" aria-hidden focusable="false">
      <rect className="d-frame" x="6" y="6" width="228" height="228" rx="34" />
      <rect className="d-frame-in" x="16" y="16" width="208" height="208" rx="26" />
      {BOLTS.map((a, i) => (
        <g key={a} transform={`rotate(${a} 120 120)`}>
          <rect className={`d-bolt${i < bolts ? " shut" : ""}`} x="112" y="20" width="16" height="30" rx="5" />
        </g>
      ))}
      <circle className="d-plate" cx="120" cy="120" r="84" />
      <circle className="d-ring" cx="120" cy="120" r="84" />
      {TICKS.map((a, i) => (
        <line key={a} className={i % 4 === 0 ? "d-tick big" : "d-tick"} x1="120" x2="120" y1="44" y2={i % 4 === 0 ? 54 : 50} transform={`rotate(${a} 120 120)`} />
      ))}
      <g className="d-wheel">
        {[0, 120, 240].map((a) => (
          <g key={a} transform={`rotate(${a} 120 120)`}>
            <line className="d-spoke" x1="120" x2="120" y1="90" y2="68" />
            <circle className="d-knob" cx="120" cy="65" r="6" />
          </g>
        ))}
      </g>
      <circle className="d-hub" cx="120" cy="120" r="32" />
      <g className="d-symbol" transform="translate(101 101) scale(0.6)">
        {SYMBOL_PATHS.map((d) => <path key={d} d={d} />)}
      </g>
    </svg>
  );
}
