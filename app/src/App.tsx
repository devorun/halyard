import { lazy, Suspense } from "react";
import { BrowserRouter, NavLink, Route, Routes } from "react-router";
import { Anchor, LoaderCircle } from "lucide-react";
import { Landing } from "./routes/Landing.tsx";
import { Proof } from "./routes/Proof.tsx";

// The panel carries the Stellar SDK and ML-DSA; it is a separate chunk loaded only on /app.
const Panel = lazy(() => import("./panel/Panel.tsx"));

export function App() {
  return (
    <BrowserRouter>
      <div className="shell">
        <header className="topbar">
          <NavLink to="/" className="brand" end>
            <Anchor size={20} aria-hidden /> Halyard
          </NavLink>
          <nav className="nav">
            <NavLink to="/app">Panel</NavLink>
            <NavLink to="/proof">Proof</NavLink>
          </nav>
          <span className="pill">Testnet only · not audited · not for real funds</span>
        </header>
        <main>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route
              path="/app"
              element={
                <Suspense fallback={<p className="muted row"><LoaderCircle className="spin" size={16} /> Loading the panel…</p>}>
                  <Panel />
                </Suspense>
              }
            />
            <Route path="/proof" element={<Proof />} />
            <Route path="*" element={<p className="muted">Page not found.</p>} />
          </Routes>
        </main>
        <footer>Halyard · MIT · Stellar testnet only. Not audited. Not for real funds.</footer>
      </div>
    </BrowserRouter>
  );
}
