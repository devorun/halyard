// Contract deployment with the SDK (no stellar-cli keys involved): upload the wasm,
// then create an instance with its constructor arguments. A G account pays and deploys.
// Browser-safe; uploadWasm (from a file path) is in node.ts.
import { Address, Keypair, Operation, scValToNative, xdr } from "@stellar/stellar-sdk";
import { sha256 } from "@noble/hashes/sha2.js";
import { fromHex, randomBytes, toHex } from "./bytes.ts";
import type { Chain, TxOutcome } from "./tx.ts";

export interface Upload {
  readonly wasmHash: string;
  readonly wasmBytes: number;
  readonly outcome: TxOutcome;
}

export interface Deployment {
  readonly contractId: string;
  readonly outcome: TxOutcome;
}

/** Uploads wasm bytes. Uploading code that is already on the ledger is allowed and still produces a tx. */
export async function uploadWasmBytes(chain: Chain, payer: Keypair, wasm: Uint8Array, label = "wasm"): Promise<Upload> {
  const outcome = await chain.invoke(payer, [Operation.uploadContractWasm({ wasm })]);
  if (outcome.status !== "SUCCESS") throw new Error(`upload of ${label} failed: ${outcome.status} ${outcome.txResult}`);
  const wasmHash = toHex(sha256(wasm));
  const returned = outcome.returnValue ? toHex(scValToNative(outcome.returnValue) as Uint8Array) : wasmHash;
  if (returned !== wasmHash) throw new Error(`upload returned hash ${returned}, expected ${wasmHash}`);
  return { wasmHash, wasmBytes: wasm.length, outcome };
}

/** Creates a contract instance from uploaded code, running its constructor. */
export async function deployContract(chain: Chain, payer: Keypair, wasmHash: string, constructorArgs: xdr.ScVal[] = []): Promise<Deployment> {
  const op = Operation.createCustomContract({
    address: Address.fromString(payer.publicKey()),
    wasmHash: fromHex(wasmHash),
    salt: randomBytes(32),
    constructorArgs,
  });
  const outcome = await chain.invoke(payer, [op]);
  if (outcome.status !== "SUCCESS" || !outcome.returnValue) throw new Error(`deploy failed: ${outcome.status} ${outcome.txResult}`);
  return { contractId: Address.fromScVal(outcome.returnValue).toString(), outcome };
}
