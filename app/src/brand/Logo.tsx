import { SYMBOL_PATHS, SYMBOL_VIEWBOX } from "./symbol.ts";

/** The Halyard symbol, drawn in `currentColor`. Decorative unless a title is given. */
export function BrandSymbol({ className = "symbol", title }: { className?: string; title?: string }) {
  return (
    <svg className={className} viewBox={SYMBOL_VIEWBOX} fill="currentColor" role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      {SYMBOL_PATHS.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** Symbol + live "Halyard" text in Inter (the wordmark is text, not an image). */
export function Wordmark() {
  return (
    <>
      <BrandSymbol />
      <span className="brand-word">Halyard</span>
    </>
  );
}
