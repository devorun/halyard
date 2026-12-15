/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_RPC_URL?: string;
  readonly VITE_HORIZON_URL?: string;
  readonly VITE_FRIENDBOT_URL?: string;
  readonly VITE_MLDSA_VERIFIER?: string;
  readonly VITE_ED25519_VERIFIER?: string;
  readonly VITE_SPENDING_LIMIT_POLICY?: string;
  readonly VITE_ALLOWLIST_POLICY?: string;
  readonly VITE_ACCOUNT_WASM_HASH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
