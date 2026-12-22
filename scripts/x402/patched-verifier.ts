// Builds the patched x402 "exact" verifier for Stellar that the local demo facilitator uses.
//
// The published package in node_modules stays untouched. Its ESM build is copied to a temporary directory in .x402/
// (gitignored, inside the repository so that its imports resolve), the diff in patches/ is applied to the copy with
// `git apply`, and the copy is imported and removed. Both the input and the result are checked against pinned SHA-256
// values, so another package version or an edited patch stops here.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ExactStellarScheme } from "@x402/stellar/exact/facilitator";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PACKAGE_DIR = `${ROOT}node_modules/@x402/stellar`;
const VERIFIER = "dist/esm/exact/facilitator/index.mjs";

export const UPSTREAM = {
  package: "@x402/stellar",
  version: "2.34.0",
  license: "Apache-2.0",
  /** Commit named by the package's npm provenance attestation. */
  commit: "6db240ae6b70fd8b5bc9eb02b9224c53a9d664da",
  file: VERIFIER,
  sha256: "aa6adc4ac503f126a31c2b46f12095bb32912d12852f78505ccc918574346c15",
} as const;

export const PATCH = {
  file: "patches/x402-stellar-2.34.0-policy-events.patch",
  /** SHA-256 of the verifier file after the patch. */
  resultSha256: "d7e708215f2770be083bfb92bb2cebd6346e926ea3a880d2bcf58cc3b3a04527",
} as const;

/**
 * Safety ceiling for one settlement, in stroops (50 XLM). Upstream's default is 50,000. The recorded run of 2026-12-21
 * used 400,000; on 2026-12-22 testnet's rent price rose about 300 times and the same payment needs 112 million.
 */
export const DEFAULT_MAX_FEE_STROOPS = 500_000_000;

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

function expectHash(what: string, path: string, want: string) {
  const got = sha256(path);
  if (got !== want) throw new Error(`${what}: SHA-256 ${got}, expected ${want}`);
}

/** Fee ceiling from X402_MAX_FEE_STROOPS, or the default. */
export function maxFeeStroops(value: string | undefined = process.env.X402_MAX_FEE_STROOPS): number {
  if (value === undefined || value === "") return DEFAULT_MAX_FEE_STROOPS;
  if (!/^[1-9]\d{0,8}$/.test(value)) throw new Error("X402_MAX_FEE_STROOPS must be a whole number of stroops between 1 and 999999999");
  return Number(value);
}

/** Copies the pinned package, applies the patch and returns the patched scheme class. */
export async function loadPatchedScheme(): Promise<typeof ExactStellarScheme> {
  const { version } = JSON.parse(readFileSync(`${PACKAGE_DIR}/package.json`, "utf8")) as { version: string };
  if (version !== UPSTREAM.version) throw new Error(`${UPSTREAM.package} is ${version}, the patch is for ${UPSTREAM.version}`);
  expectHash("published verifier", `${PACKAGE_DIR}/${VERIFIER}`, UPSTREAM.sha256);

  mkdirSync(`${ROOT}.x402`, { recursive: true });
  const out = mkdtempSync(`${ROOT}.x402/patched-`);
  try {
    cpSync(`${PACKAGE_DIR}/dist/esm`, `${out}/dist/esm`, { recursive: true });
    // The ceiling keeps git from treating the copy as part of this repository, so the patch paths are relative to it.
    execFileSync("git", ["apply", "--whitespace=nowarn", `${ROOT}${PATCH.file}`], {
      cwd: out,
      env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(out) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    expectHash("patched verifier", `${out}/${VERIFIER}`, PATCH.resultSha256);
    return ((await import(pathToFileURL(`${out}/${VERIFIER}`).href)) as { ExactStellarScheme: typeof ExactStellarScheme }).ExactStellarScheme;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
