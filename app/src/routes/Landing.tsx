import { Link } from "react-router";

// Placeholder: the landing page is written later (day 5+). Kept light: no SDK, no crypto.
export function Landing() {
  return (
    <section className="hero">
      <h1>Halyard</h1>
      <p>
        A Stellar smart account vault owned by a post-quantum ML-DSA-65 key, with limited, revocable spending rules for
        Ed25519 agents. Testnet only.
      </p>
      <p className="small">This page is a placeholder. The working product is the panel.</p>
      <Link className="button" to="/app">Open the panel</Link>
    </section>
  );
}
