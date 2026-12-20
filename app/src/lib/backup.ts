// Encrypted vault backup: WebCrypto only (PBKDF2-SHA256 → AES-256-GCM), no extra crypto package.
//
// File (JSON, safe to store anywhere; useless without the password):
//   { format, version, kdf: { name, hash, iterations, salt }, cipher: { name, iv }, ciphertext }
// The header (everything except ciphertext) is bound to the ciphertext as AES-GCM additional data,
// so changing the iteration count or the format breaks decryption instead of weakening it.
import { fromBase64, toBase64 } from "../../../packages/client/src/bytes.ts";

export const BACKUP_FORMAT = "halyard-vault-backup";
export const BACKUP_VERSION = 1;
/** OWASP 2023 figure for PBKDF2-HMAC-SHA256. */
export const PBKDF2_ITERATIONS = 600_000;
const MIN_ITERATIONS = 100_000;
/** A crafted file with more iterations would keep the tab busy for minutes or hours (REVIEW I-01). */
export const MAX_ITERATIONS = 10_000_000;
export const MIN_PASSWORD_LENGTH = 10;

/** Everything needed to pick the vault up again. Testnet keys only. */
export interface VaultSecrets {
  readonly network: "testnet";
  /** 32-byte ML-DSA-65 keygen seed, hex. */
  readonly ownerSeed: string;
  /** Secret of the temporary testnet fee-payer G account. */
  readonly payerSecret: string;
  /** The vault (Halyard smart account) contract id. */
  readonly account: string;
  /** Demo agent Ed25519 secret, if one was created. */
  readonly agentSecret?: string;
  /** Agent fee payer secret, if one was created. */
  readonly agentPayerSecret?: string;
  /** "Attacker" account secret (stolen-key scenario), if one was created. */
  readonly attackerSecret?: string;
  /** Active agent rule id, if any. */
  readonly agentRuleId?: number | null;
  /** Demo recipients (public addresses only). */
  readonly demo?: { readonly a: string; readonly b: string; readonly c: string; readonly attacker: string };
  /** Shared contracts this vault was created against. */
  readonly contracts: { readonly mldsaVerifier: string; readonly ed25519Verifier: string; readonly spendingLimitPolicy: string; readonly allowlistPolicy: string };
}

export interface BackupFile {
  readonly format: typeof BACKUP_FORMAT;
  readonly version: number;
  readonly kdf: { readonly name: "PBKDF2"; readonly hash: "SHA-256"; readonly iterations: number; readonly salt: string };
  readonly cipher: { readonly name: "AES-GCM"; readonly iv: string };
  readonly ciphertext: string;
}

export class BackupError extends Error {
  readonly kind: "wrong-password" | "bad-file" | "weak-password";
  constructor(kind: BackupError["kind"], message: string) {
    super(message);
    this.kind = kind;
  }
}

const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();

function header(f: Omit<BackupFile, "ciphertext">): Uint8Array<ArrayBuffer> {
  return enc.encode(JSON.stringify({ format: f.format, version: f.version, kdf: f.kdf, cipher: f.cipher }));
}

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

const random = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n));

export async function encryptBackup(secrets: VaultSecrets, password: string, iterations = PBKDF2_ITERATIONS): Promise<BackupFile> {
  if (password.length < MIN_PASSWORD_LENGTH) throw new BackupError("weak-password", `use a password of at least ${MIN_PASSWORD_LENGTH} characters`);
  const salt = random(16);
  const iv = random(12);
  const head: Omit<BackupFile, "ciphertext"> = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations, salt: toBase64(salt) },
    cipher: { name: "AES-GCM", iv: toBase64(iv) },
  };
  const key = await deriveKey(password, salt, iterations);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv, additionalData: header(head) }, key, enc.encode(JSON.stringify(secrets)));
  return { ...head, ciphertext: toBase64(new Uint8Array(ct)) };
}

function bytes(b64: unknown, what: string): Uint8Array<ArrayBuffer> {
  if (typeof b64 !== "string") throw new BackupError("bad-file", `backup file: ${what} missing`);
  try {
    return new Uint8Array(fromBase64(b64));
  } catch {
    throw new BackupError("bad-file", `backup file: ${what} is not base64`);
  }
}

/** Parses and checks the outer file; throws BackupError("bad-file") for anything that is not a Halyard backup. */
export function parseBackup(text: string): BackupFile {
  let f: BackupFile;
  try {
    f = JSON.parse(text) as BackupFile;
  } catch {
    throw new BackupError("bad-file", "this is not a Halyard backup file (not JSON)");
  }
  if (f?.format !== BACKUP_FORMAT) throw new BackupError("bad-file", "this is not a Halyard backup file");
  if (f.version !== BACKUP_VERSION) throw new BackupError("bad-file", `unsupported backup version ${String(f.version)}`);
  if (f.kdf?.name !== "PBKDF2" || f.kdf.hash !== "SHA-256" || !Number.isInteger(f.kdf.iterations) || f.kdf.iterations < MIN_ITERATIONS || f.kdf.iterations > MAX_ITERATIONS) {
    throw new BackupError("bad-file", "backup file: unsupported key derivation settings");
  }
  if (f.cipher?.name !== "AES-GCM") throw new BackupError("bad-file", "backup file: unsupported cipher");
  return f;
}

export async function decryptBackup(text: string, password: string): Promise<VaultSecrets> {
  const f = parseBackup(text);
  const salt = bytes(f.kdf.salt, "salt");
  const iv = bytes(f.cipher.iv, "iv");
  const ct = bytes(f.ciphertext, "ciphertext");
  const key = await deriveKey(password, salt, f.kdf.iterations);
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt({ name: "AES-GCM", iv, additionalData: header(f) }, key, ct);
  } catch {
    // AES-GCM cannot tell a wrong password from a modified file.
    throw new BackupError("wrong-password", "wrong password, or the backup file was modified");
  }
  const s = JSON.parse(new TextDecoder().decode(plain)) as VaultSecrets;
  if (s.network !== "testnet" || typeof s.ownerSeed !== "string" || typeof s.payerSecret !== "string" || typeof s.account !== "string") {
    throw new BackupError("bad-file", "backup file: missing vault fields");
  }
  return s;
}
