// The landing page (/). Light by design: no Stellar SDK, no ML-DSA. Proof data comes from a build-time
// summary of docs/proof/latest.json (virtual:proof-summary); live data from plain fetch (lib/live.ts).
import { useState } from "react";
import { Link } from "react-router";
import { ArrowRight, ExternalLink, Flame, Hourglass, KeyRound, Play } from "lucide-react";
import summary from "virtual:proof-summary";
import { ConnectAgent } from "../site/ConnectAgent.tsx";
import { HowItWorks } from "../site/HowItWorks.tsx";
import { LiveStatus } from "../site/LiveStatus.tsx";
import { recordedTheft, RobStage, useRob } from "../site/RobStage.tsx";
import { TxFeed } from "../site/TxFeed.tsx";
import { AddressId, Ext, REPO, repoFile, SectionHead, useReveal } from "../site/ui.tsx";

const NIST_IR_8547 = "https://csrc.nist.gov/pubs/ir/8547/final";
const CAP_87 = "https://github.com/stellar/stellar-protocol/blob/master/core/cap-0087.md";
const CAP_84 = "https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md";
const SPIKE = "docs/SPIKE.md";
const VIDEO_ID = "Pty7i3OD2rg";
const VIDEO_URL = `https://youtu.be/${VIDEO_ID}`;

function Hero() {
  const { view, start } = useRob();
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-bg" aria-hidden />
      <div className="container hero-grid">
        <div className="hero-copy">
          <h1 id="hero-title">
            Give your AI agent a <span className="accent">budget</span>, not your keys.
          </h1>
          <p className="hero-sub">
            Halyard is a vault for your agent's money. The agent gets its own key, and the vault refuses any payment above
            the budget you set or to an address you have not approved.
          </p>
          <div className="hero-cta">
            <button type="button" className="btn btn-primary btn-lg" onClick={start} disabled={view.kind !== "idle" && view.kind !== "load-failed"}>
              Try to rob this vault
            </button>
            <p className="hero-cta-note">You get the agent's key. Setup takes about half a minute, with test money and no wallet.</p>
          </div>
          <ul className="hero-links">
            <li><Link to="/app">Open the panel <ArrowRight size={14} aria-hidden /></Link></li>
            <li><Link to="/proof">See on-chain proof <ArrowRight size={14} aria-hidden /></Link></li>
            <li><a href="#video"><Play size={12} aria-hidden /> Watch the video (2:25)</a></li>
          </ul>
          <p className="hero-fine">Testnet only. Not audited. Not for real funds.</p>
        </div>
        <div className="hero-product">
          <RobStage view={view} start={start} recorded={recordedTheft(summary.feed)} recordedAt={summary.finishedAt} />
        </div>
      </div>
    </section>
  );
}

function Replay() {
  return (
    <section className="section" aria-labelledby="replay-title">
      <div className="container replay">
        <SectionHead
          id="replay-title"
          eyebrow="Recorded run"
          title="Paid, refused, revoked."
          tone="Every step is a transaction."
          lede={<>One recorded testnet run, step by step. The refused payments were sent on purpose, so the refusals are on-chain too.</>}
        />
        <div className="reveal">
          <TxFeed items={summary.feed} runId={summary.runId} finishedAt={summary.finishedAt} limit={summary.limitStroops} />
        </div>
      </div>
    </section>
  );
}

function TrustLine() {
  return (
    <div className="trust" role="note" aria-label="Built on">
      <div className="container">
        <span>Stellar Protocol {summary.protocol}</span>
        <span aria-hidden>·</span>
        <span>OpenZeppelin smart accounts</span>
        <span aria-hidden>·</span>
        <span>ML-DSA-65 (FIPS 204)</span>
      </div>
    </div>
  );
}

function Problem() {
  return (
    <section className="section" aria-labelledby="problem-title">
      <div className="container">
        <SectionHead id="problem-title" eyebrow="The problem" title="Agents need to pay." tone="Handing them a key hands them everything." />
        <div className="cards-3">
          <article className="feature card reveal">
            <span className="feature-icon"><KeyRound size={18} aria-hidden /></span>
            <h3>A key is all or nothing.</h3>
            <p>An agent holding your Stellar secret key can sign any payment: the whole balance, to anyone, at any time. The key has no notion of a limit.</p>
          </article>
          <article className="feature card reveal">
            <span className="feature-icon"><Hourglass size={18} aria-hidden /></span>
            <h3>Ed25519 has an end date.</h3>
            <p>
              NIST IR 8547 (final, 2026) deprecates quantum-vulnerable digital signatures, EdDSA included, after 2030 and
              disallows them under NIST standards and guidelines after 2035. Stellar accounts sign with Ed25519.
            </p>
            <Ext href={NIST_IR_8547} className="feature-link">
              NIST IR 8547 on csrc.nist.gov <ExternalLink size={12} aria-hidden />
            </Ext>
          </article>
          <article className="feature card reveal">
            <span className="feature-icon"><Flame size={18} aria-hidden /></span>
            <h3>A leaked key has no ceiling.</h3>
            <p>Agents run on servers, in containers, next to prompts and logs. When an agent's key leaks, the loss is whatever the account holds.</p>
          </article>
        </div>
      </div>
    </section>
  );
}

function How() {
  return (
    <section className="section section-how" aria-labelledby="how-title">
      <div className="container">
        <SectionHead
          id="how-title"
          eyebrow="How it works"
          title="Limits live on-chain."
          tone="The agent cannot change them."
          lede="The vault is a Stellar smart account owned by a post-quantum ML-DSA-65 key. The agent's own Ed25519 key has a spending limit and a recipient list, both enforced on-chain. One owner signature revokes it."
        />
        <HowItWorks />
      </div>
    </section>
  );
}

// Click to load: nothing is requested from YouTube until the visitor presses play. The site sends no referrer
// (Referrer-Policy: no-referrer); the iframe sends its origin, which YouTube needs to play an embed.
function Video() {
  const [playing, setPlaying] = useState(false);
  return (
    <section className="section" id="video" aria-labelledby="video-title">
      <div className="container">
        <SectionHead
          id="video-title"
          eyebrow="Demo video"
          title="See it run."
          tone="Two minutes, twenty-five seconds."
          lede={
            <>
              The panel scenes are one real testnet run, with the waits shortened. The x402 scene uses our local, patched
              facilitator. The voice-over is AI-generated.
            </>
          }
        />
        <div className="video reveal">
          {playing ? (
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${VIDEO_ID}?autoplay=1&rel=0`}
              title="Halyard demo video"
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : (
            <button type="button" className="video-poster" onClick={() => setPlaying(true)}>
              <span className="video-play" aria-hidden><Play size={28} /></span>
              <span className="video-title">Play the demo video <span className="muted">· 2:25</span></span>
              <span className="video-chapters" aria-hidden>Protect ownership · Constrain autonomy · Verify everything</span>
              <span className="video-note">Loads the YouTube player (youtube-nocookie.com) only after you click.</span>
            </button>
          )}
        </div>
        <p className="video-alt small muted">
          Or watch it <Ext href={VIDEO_URL}>on YouTube <ExternalLink size={12} aria-hidden /></Ext>
        </p>
      </div>
    </section>
  );
}

function Numbers() {
  const stats = [
    { value: `${summary.matched}/${summary.steps}`, label: "steps matched on testnet", to: "/proof", source: "Reference run" },
    { value: String(summary.rejections), label: "out-of-policy payments rejected on-chain", to: "/proof?filter=rejected", source: "Rejected rows" },
    { value: "3,309", label: "bytes per ML-DSA-65 signature", href: repoFile(SPIKE, "#12-starseal-verifier"), source: "SPIKE §1.2" },
    { value: "1.2%", label: "of the per-tx CPU limit for an ML-DSA-65 signed transfer", href: repoFile(SPIKE, "#4-measurements"), source: "SPIKE §4" },
  ];
  return (
    <section className="section" aria-labelledby="numbers-title">
      <div className="container">
        <h2 id="numbers-title" className="sr-only">In numbers</h2>
        <dl className="stats reveal">
          {stats.map((s) => (
            <div className="stat" key={s.label}>
              <dt className="stat-label">{s.label}</dt>
              <dd className="stat-value">{s.value}</dd>
              <dd className="stat-source">
                {s.to ? (
                  <Link to={s.to}>{s.source} <ArrowRight size={12} aria-hidden /></Link>
                ) : (
                  <Ext href={s.href!}>{s.source} <ExternalLink size={12} aria-hidden /></Ext>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Live() {
  return (
    <section className="section" aria-labelledby="live-title">
      <div className="container">
        <SectionHead
          id="live-title"
          eyebrow="Live status"
          title="A showcase vault, read live."
          tone="Not a screenshot."
          lede={
            <>
              This showcase vault was set up for this page on the shared contracts. Its agent may spend 50 XLM per 24 hours,
              to recipients A and B only, and the rule is never revoked. Every value below comes straight from the Stellar
              testnet RPC and Horizon in your browser.
            </>
          }
        />
        <div className="reveal">
          <LiveStatus />
        </div>
      </div>
    </section>
  );
}

function TryBand() {
  return (
    <section className="section" aria-labelledby="try-title">
      <div className="container">
        <div className="try reveal">
          <div>
            <h2 id="try-title">
              Create a vault in about 20 seconds. <span className="tone">No wallet, no install.</span>
            </h2>
            <p className="muted">The panel generates an ML-DSA-65 key in your browser, funds a testnet fee payer from Friendbot and deploys your own vault.</p>
          </div>
          <Link to="/app" className="btn btn-primary btn-lg">
            Open the panel <ArrowRight size={16} aria-hidden />
          </Link>
        </div>
      </div>
    </section>
  );
}

function Technical() {
  return (
    <section className="section" aria-labelledby="tech-title">
      <div className="container">
        <SectionHead id="tech-title" eyebrow="Under the hood" title="Standard parts, checked on-chain." tone="Every ID opens on stellar.expert." />
        <div className="tech reveal">
          <ul className="tech-list">
            <li>
              <h3>Stellar Protocol 30</h3>
              <p>
                <Ext href={CAP_87}>CAP-87</Ext>: host functions for ML-DSA signature verification. The vault's owner signature is
                checked by <span className="mono">verify_sig_ml_dsa_65</span>. <Ext href={CAP_84}>CAP-84</Ext>: muxed contract
                addresses (W), which the allowlist rejects.
              </p>
            </li>
            <li>
              <h3>OpenZeppelin smart account</h3>
              <p><span className="mono">stellar-accounts</span> 0.8.0: context rules, external signers, and the spending limit policy from OpenZeppelin's examples.</p>
            </li>
            <li>
              <h3>ML-DSA-65 verifier</h3>
              <p>Starseal's stateless verifier contract (MIT), FIPS 204 pure ML-DSA, 3,309-byte signatures over the account's 32-byte auth digest.</p>
            </li>
            <li>
              <h3>Allowlist policy</h3>
              <p>Our own policy: XLM <span className="mono">transfer</span> only, at most 20 G or C recipients, muxed M and W addresses rejected.</p>
            </li>
            <li>
              <h3>Client</h3>
              <p>TypeScript on <span className="mono">@stellar/stellar-sdk</span> 17 and <span className="mono">@noble/post-quantum</span> 0.8; keys stay in the browser tab.</p>
            </li>
          </ul>
          <div className="card tech-ids">
            <h3>Reference deployment</h3>
            <p className="muted small">Run {summary.runId}. Shared by every vault the panel creates.</p>
            <dl>
              {summary.contracts.map((c) => (
                <div key={c.key} className="tech-id">
                  <dt>{c.label}</dt>
                  <dd><AddressId id={c.id} /></dd>
                </div>
              ))}
              {summary.showcase && (
                <div className="tech-id">
                  <dt>Showcase vault (live status above)</dt>
                  <dd><AddressId id={summary.showcase.vault} /></dd>
                </div>
              )}
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}

const HONEST = [
  ["The agent key is Ed25519.", "It is quantum-vulnerable; Halyard caps what a stolen agent key can move, it does not make the key safe."],
  ["Unaudited code signs.", "The Starseal verifier, our allowlist policy and client, and @noble/post-quantum have no independent audit."],
  ["Rust tests mock ML-DSA.", "The SDK test host has no ML-DSA host function; real verification is shown by the testnet runs."],
  ["Keys live in your tab.", "Nothing goes to a server, and a reload forgets them unless you download the encrypted backup."],
  ["Contracts are shared.", "Every vault uses the policies of the reference run, so a testnet reset takes them all down at once."],
  ["OpenZeppelin is unmodified.", "stellar-accounts 0.8.0 is used as published, with the spending limit policy from its examples."],
] as const;

function Honesty() {
  return (
    <section className="section" aria-labelledby="honest-title">
      <div className="container">
        <div className="honest reveal">
          <div className="honest-head">
            <div>
              <p className="eyebrow">Read this first</p>
              <h2 id="honest-title">Testnet only. Not audited. Not for real funds.</h2>
            </div>
            <Ext href={`${REPO}#limits-what-is-mocked-or-not-done-yet`} className="honest-more">
              Full list in the README <ExternalLink size={12} aria-hidden />
            </Ext>
          </div>
          <ul>
            {HONEST.map(([title, text]) => (
              <li key={title}>
                <strong>{title}</strong> {text}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

export function Landing() {
  const ref = useReveal<HTMLDivElement>();
  return (
    <div ref={ref}>
      <Hero />
      <TrustLine />
      <Problem />
      <How />
      <Replay />
      <Video />
      <Numbers />
      <Live />
      {summary.mcp && <ConnectAgent refusal={summary.mcp} />}
      <TryBand />
      <Technical />
      <Honesty />
    </div>
  );
}
