// Public, non-secret panel configuration. Every value can be overridden with a VITE_ variable
// at build time (see .env.example); the defaults are the reference testnet deployment
// (docs/proof/latest.json, run 2026-12-14T23-14-26Z).
import { Asset } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE, type NetworkConfig } from "../../../packages/client/src/index.ts";

const env = import.meta.env;

export const REFERENCE = {
  runId: "2026-12-14T23-14-26Z",
  mldsaVerifier: "CAM3WAGHLTZ7PGJA26VUN3BAXZ5CHFCLNMB65HZDB6CU7NJK6RDKLVHV",
  ed25519Verifier: "CAJ3M6BYG7BN5J2RRGRNYNOI72S4DGBX7FOJS7ELMSQXYQXVKNJAR4HL",
  spendingLimitPolicy: "CDE2GYP4ZM3DS2IYUTGB6Q4GEXSFRSOLC2SEJ6SDTU5BRVYMTCJETU5R",
  allowlistPolicy: "CCXBRDZTPWH6IFKRSPOEJFPLYNTGYLYNLK4BPJVMECHRBNCS4ZKVMPFX",
  accountWasmHash: "e5eefebe1b18abfe248563c4d03df8f452cb96fc1b1b32459fe6bb8855cce198",
} as const;

export interface PanelConfig {
  readonly network: NetworkConfig;
  readonly mldsaVerifier: string;
  readonly ed25519Verifier: string;
  readonly spendingLimitPolicy: string;
  readonly allowlistPolicy: string;
  /** Hash of the Halyard account wasm already on the ledger; each vault is a new instance of it. */
  readonly accountWasmHash: string;
  /** Native XLM Stellar Asset Contract on testnet. */
  readonly token: string;
}

export const config: PanelConfig = {
  network: {
    rpcUrl: env.VITE_RPC_URL || "https://soroban-testnet.stellar.org",
    passphrase: TESTNET_PASSPHRASE,
    friendbotUrl: env.VITE_FRIENDBOT_URL || "https://friendbot.stellar.org",
    horizonUrl: env.VITE_HORIZON_URL || "https://horizon-testnet.stellar.org",
  },
  mldsaVerifier: env.VITE_MLDSA_VERIFIER || REFERENCE.mldsaVerifier,
  ed25519Verifier: env.VITE_ED25519_VERIFIER || REFERENCE.ed25519Verifier,
  spendingLimitPolicy: env.VITE_SPENDING_LIMIT_POLICY || REFERENCE.spendingLimitPolicy,
  allowlistPolicy: env.VITE_ALLOWLIST_POLICY || REFERENCE.allowlistPolicy,
  accountWasmHash: env.VITE_ACCOUNT_WASM_HASH || REFERENCE.accountWasmHash,
  token: Asset.native().contractId(TESTNET_PASSPHRASE),
};
