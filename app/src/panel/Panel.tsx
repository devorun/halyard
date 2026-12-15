// Placeholder for step A; the panel is built in steps B and C.
import { config } from "../lib/config.ts";

export default function Panel() {
  return (
    <section className="card">
      <h2>Panel</h2>
      <p className="muted small">Coming next. Shared contracts: ML-DSA verifier <code>{config.mldsaVerifier}</code>.</p>
    </section>
  );
}
