import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from "react-router";
import { ExternalLink, LoaderCircle } from "lucide-react";
import { Wordmark } from "./brand/Logo.tsx";
import { Landing } from "./routes/Landing.tsx";
import { REPO, repoFile } from "./site/ui.tsx";

// The panel carries the Stellar SDK and ML-DSA; the proof page carries every proof row. Both are separate
// chunks, so the landing page loads neither.
const Panel = lazy(() => import("./panel/Panel.tsx"));
const Proof = lazy(() => import("./routes/Proof.tsx"));

function Loading({ what }: { what: string }) {
  return (
    <div className="container">
      <p className="loading" role="status">
        <LoaderCircle className="spin" size={16} aria-hidden /> Loading {what}…
      </p>
    </div>
  );
}

const TITLES: Record<string, string> = {
  "/": "Halyard: give your AI agent a budget, not your keys (Stellar testnet)",
  "/app": "Panel · Halyard (testnet)",
  "/proof": "On-chain proof · Halyard (testnet)",
};

function RouteEffects() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    document.title = TITLES[pathname] ?? "Halyard (testnet)";
    if (!hash) window.scrollTo(0, 0);
  }, [pathname, hash]);
  return null;
}

function Header() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header className={`site-header${scrolled ? " scrolled" : ""}`}>
      <div className="container">
        <Link to="/" className="brand" aria-label="Halyard home">
          <Wordmark />
        </Link>
        <nav className="nav" aria-label="Main">
          <NavLink to="/" end className="hide-sm">Overview</NavLink>
          <NavLink to="/app">Panel</NavLink>
          <NavLink to="/proof">Proof</NavLink>
          <a href={REPO} target="_blank" rel="noreferrer noopener" className="ext">
            GitHub <ExternalLink size={12} aria-hidden />
          </a>
        </nav>
        <div className="header-end">
          <span className="badge badge-testnet" title="Stellar testnet only. Not audited. Not for real funds.">Testnet</span>
        </div>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="about">
          <Link to="/" className="brand" aria-label="Halyard home">
            <Wordmark />
          </Link>
          <p>
            A post-quantum vault with limited agent rights on Stellar. Built for Stellar Hacks: Full Orbit.
            <br />
            Testnet only. Not audited. Not for real funds.
          </p>
        </div>
        <nav aria-label="Product">
          <h2>Product</h2>
          <ul>
            <li><Link to="/app">Panel</Link></li>
            <li><Link to="/proof">On-chain proof</Link></li>
            <li><a href={REPO} target="_blank" rel="noreferrer noopener">GitHub</a></li>
          </ul>
        </nav>
        <nav aria-label="Attributions">
          <h2>Built on</h2>
          <ul>
            <li><a href="https://github.com/OpenZeppelin/stellar-contracts" target="_blank" rel="noreferrer noopener">OpenZeppelin stellar-contracts (MIT)</a></li>
            <li><a href="https://github.com/Starseal-soroban/Starseal" target="_blank" rel="noreferrer noopener">Starseal ML-DSA verifier (MIT)</a></li>
            <li><a href="https://github.com/paulmillr/noble-post-quantum" target="_blank" rel="noreferrer noopener">@noble/post-quantum (MIT)</a></li>
            <li><a href={repoFile("THIRD_PARTY_NOTICES.md")} target="_blank" rel="noreferrer noopener">All notices, fonts and icons</a></li>
          </ul>
        </nav>
        <div className="fine">
          <span>
            <a href={repoFile("LICENSE")} target="_blank" rel="noreferrer noopener">MIT License</a> · Stellar testnet only
          </span>
          <span>Built for Stellar Hacks: Full Orbit</span>
        </div>
      </div>
    </footer>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <RouteEffects />
      <a href="#main" className="skip-link">Skip to content</a>
      <div className="shell">
        <Header />
        <main id="main" tabIndex={-1}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route
              path="/app"
              element={
                <Suspense fallback={<Loading what="the panel" />}>
                  <Panel />
                </Suspense>
              }
            />
            <Route
              path="/proof"
              element={
                <Suspense fallback={<Loading what="the proof records" />}>
                  <Proof />
                </Suspense>
              }
            />
            <Route
              path="*"
              element={
                <div className="container page">
                  <h1>Page not found.</h1>
                  <p className="muted"><Link to="/">Back to the overview</Link></p>
                </div>
              }
            />
          </Routes>
        </main>
        <Footer />
      </div>
    </BrowserRouter>
  );
}
