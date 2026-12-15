// The Halyard symbol: two sails and a hull, redrawn by hand as flat SVG paths from the chosen logo concept
// (assets/brand/source/halyard-logo-concept.png). This file is the single source of the mark: the header
// (brand/Logo.tsx), the favicons, the apple-touch icon, the Open Graph image and the SVG files in
// assets/brand/ are all generated from it (`npm run brand:gen`). Replace the paths here to change the mark.

export const SYMBOL_VIEWBOX = "0 0 64 64";

/** Main sail, jib and hull, in a 64 × 64 box. Flat fills, no strokes. */
export const SYMBOL_PATHS: readonly string[] = [
  "M34.1 8.1C45.7 14.9 55.2 27.7 59 41.3L30.6 43.8C31.4 31.7 32.1 19.2 34.1 8.1Z",
  "M30.1 19.4C31.1 28.2 30.4 38.3 25.1 45.8C18.1 47.1 11 48.8 4 50.8C14 42.5 23.6 30.7 30.1 19.4Z",
  "M14.8 53.6C24.8 48.8 41.2 46.1 60 46.1C54.2 49.8 50.2 53.8 46.2 55.1C36.1 55.9 24.8 55.1 14.8 53.6Z",
];

/**
 * Small sizes (16–32 px favicons): the gaps between the shapes are widened by stroking each shape with the
 * background colour, so the two sails and the hull stay apart at 16 px.
 */
export const SMALL_GAP_STROKE = 3.6;

export const BRAND_COLORS = {
  teal: "#2DD4BF",
  white: "#F5F7F8",
  black: "#0A0B0D",
} as const;

export type BrandColor = keyof typeof BRAND_COLORS;

/** A standalone SVG document of the symbol (used by scripts/brand-gen.ts). */
export function symbolSvg(fill: string, opts: { size?: number; tile?: string; tileRadius?: number; small?: boolean; inset?: number } = {}): string {
  const size = opts.size ?? 64;
  const inset = opts.inset ?? 0;
  const view = inset ? `${-inset} ${-inset} ${64 + 2 * inset} ${64 + 2 * inset}` : SYMBOL_VIEWBOX;
  const vb = 64 + 2 * inset;
  const tile = opts.tile
    ? `<rect x="${-inset}" y="${-inset}" width="${vb}" height="${vb}" rx="${opts.tileRadius ?? 0}" fill="${opts.tile}"/>`
    : "";
  const stroke = opts.small && opts.tile ? ` stroke="${opts.tile}" stroke-width="${SMALL_GAP_STROKE}" stroke-linejoin="round"` : "";
  const paths = SYMBOL_PATHS.map((d) => `<path d="${d}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}" width="${size}" height="${size}">${tile}<g fill="${fill}"${stroke}>${paths}</g></svg>\n`;
}
