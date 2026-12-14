// Contract deployment with the SDK (no stellar-cli keys involved): upload the wasm,
// then create an instance with its constructor arguments. A G account pays and deploys.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Address, Keypair, Operation, scValToNative, xdr } from "@stellar/stellar-sdk";
import { sha256 } from "@noble/hashes/sha2.js";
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

/** Uploads a wasm file. Uploading code that is already on the ledger is allowed and still produces a tx. */
export async function uploadWasm(chain: Chain, payer: Keypair, wasmPath: string): Promise<Upload> {
  const wasm = readFileSync(wasmPath);
  const outcome = await chain.invoke(payer, [Operation.uploadContractWasm({ wasm })]);
  if (outcome.status !== "SUCCESS") throw new Error(`upload of ${wasmPath} failed: ${outcome.status} ${outcome.txResult}`);
  const wasmHash = Buffer.from(sha256(wasm)).toString("hex");
  const returned = outcome.returnValue ? Buffer.from(scValToNative(outcome.returnValue) as Uint8Array).toString("hex") : wasmHash;
  if (returned !== wasmHash) throw new Error(`upload returned hash ${returned}, expected ${wasmHash}`);
  return { wasmHash, wasmBytes: wasm.length, outcome };
}

/** Creates a contract instance from uploaded code, running its constructor. */
export async function deployContract(chain: Chain, payer: Keypair, wasmHash: string, constructorArgs: xdr.ScVal[] = []): Promise<Deployment> {
  const op = Operation.createCustomContract({
    address: Address.fromString(payer.publicKey()),
    wasmHash: Buffer.from(wasmHash, "hex"),
    salt: randomBytes(32),
    constructorArgs,
  });
  const outcome = await chain.invoke(payer, [op]);
  if (outcome.status !== "SUCCESS" || !outcome.returnValue) throw new Error(`deploy failed: ${outcome.status} ${outcome.txResult}`);
  return { contractId: Address.fromScVal(outcome.returnValue).toString(), outcome };
}
