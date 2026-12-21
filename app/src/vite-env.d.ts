/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_RPC_URL?: string;
  readonly VITE_HORIZON_URL?: string;
  readonly VITE_FRIENDBOT_URL?: string;
  readonly VITE_MLDSA_VERIFIER?: string;
  readonly VITE_ED25519_VERIFIER?: string;
  readonly VITE_SPENDING_LIMIT_POLICY?: string;
  readonly VITE_ALLOWLIST_POLICY?: string;
  readonly VITE_MAX_PAYMENT_POLICY?: string;
  readonly VITE_ACCOUNT_WASM_HASH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

// Build-time proof data from docs/proof/ (see the halyard-proof-data plugin in vite.config.ts).
declare module "virtual:proof-summary" {
  const summary: import("./lib/proof-runs.ts").ProofSummary;
  export default summary;
}
declare module "virtual:proof-runs" {
  const runs: readonly import("./lib/proof-runs.ts").ProofRun[];
  export default runs;
}
