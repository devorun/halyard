// Public, non-secret panel configuration. The defaults come from config/testnet.json in the repository
// (generated from the reference run in docs/proof/latest.json by `npm run config:gen`), so a build needs
// no environment variables. Each value can still be overridden with an optional VITE_ variable at build
// time (see .env.example).
import { Asset } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE, type NetworkConfig } from "../../../packages/client/src/index.ts";
import testnet from "../../../config/testnet.json";

if (testnet.network.passphrase !== TESTNET_PASSPHRASE) throw new Error("config/testnet.json: Halyard is testnet only");

/** The reference deployment the panel reuses (shared verifiers and policies, account wasm hash). */
export const REFERENCE = testnet.reference;

/** The shared max-payment policy (optional per-payment cap), if config/testnet.json has one. */
export const MAX_PAYMENT: { policy: string; wasmHash: string } | null = (testnet as { maxPayment?: { policy: string; wasmHash: string } }).maxPayment ?? null;

export interface PanelConfig {
  readonly network: NetworkConfig;
  readonly mldsaVerifier: string;
  readonly ed25519Verifier: string;
  readonly spendingLimitPolicy: string;
  readonly allowlistPolicy: string;
  /** Halyard max-payment policy, or null: then the panel offers no per-payment cap. */
  readonly maxPaymentPolicy: string | null;
  /** Hash of the Halyard account wasm already on the ledger; each vault is a new instance of it. */
  readonly accountWasmHash: string;
  /** Native XLM Stellar Asset Contract on testnet. */
  readonly token: string;
}

/** config/testnet.json, with any non-empty VITE_ value taking precedence. */
export function panelConfig(env: ImportMetaEnv): PanelConfig {
  return {
    network: {
      rpcUrl: env.VITE_RPC_URL || testnet.network.rpcUrl,
      passphrase: TESTNET_PASSPHRASE,
      friendbotUrl: env.VITE_FRIENDBOT_URL || testnet.network.friendbotUrl,
      horizonUrl: env.VITE_HORIZON_URL || testnet.network.horizonUrl,
    },
    mldsaVerifier: env.VITE_MLDSA_VERIFIER || REFERENCE.mldsaVerifier,
    ed25519Verifier: env.VITE_ED25519_VERIFIER || REFERENCE.ed25519Verifier,
    spendingLimitPolicy: env.VITE_SPENDING_LIMIT_POLICY || REFERENCE.spendingLimitPolicy,
    allowlistPolicy: env.VITE_ALLOWLIST_POLICY || REFERENCE.allowlistPolicy,
    maxPaymentPolicy: env.VITE_MAX_PAYMENT_POLICY || MAX_PAYMENT?.policy || null,
    accountWasmHash: env.VITE_ACCOUNT_WASM_HASH || REFERENCE.accountWasmHash,
    token: Asset.native().contractId(TESTNET_PASSPHRASE),
  };
}

export const config: PanelConfig = panelConfig(import.meta.env);
