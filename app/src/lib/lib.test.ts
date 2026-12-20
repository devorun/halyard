import { describe, expect, test } from "vitest";
import { Keypair, StrKey, encodeMuxedAccount, encodeMuxedAccountToAddress, encodeMuxedContractAddress } from "@stellar/stellar-sdk";
import { addressKind, MAX_RECIPIENTS, parseRecipients } from "./address.ts";
import { BackupError, decryptBackup, encryptBackup, parseBackup, type VaultSecrets } from "./backup.ts";
import { CONTRACT_ERRORS, describeRejection, humanError } from "./errors.ts";
import { formatDuration, formatDurationLong, minutesToLedgers } from "./ledger.ts";

// Fast iteration count for tests only (the panel uses 600,000).
const ITER = 100_000;
const contract = StrKey.encodeContract(new Uint8Array(32).fill(9));

const secrets: VaultSecrets = {
  network: "testnet",
  ownerSeed: "11".repeat(32),
  payerSecret: Keypair.random().secret(),
  account: contract,
  agentRuleId: 1,
  contracts: { mldsaVerifier: contract, ed25519Verifier: contract, spendingLimitPolicy: contract, allowlistPolicy: contract },
};

describe("encrypted backup", () => {
  test("round-trips with the right password and hides the secrets", async () => {
    const file = await encryptBackup(secrets, "correct horse battery", ITER);
    const text = JSON.stringify(file);
    expect(text).not.toContain(secrets.payerSecret);
    expect(text).not.toContain(secrets.ownerSeed);
    expect(file.kdf).toMatchObject({ name: "PBKDF2", hash: "SHA-256", iterations: ITER });
    expect(file.cipher.name).toBe("AES-GCM");
    expect(await decryptBackup(text, "correct horse battery")).toEqual(secrets);
  });

  test("a wrong password is reported as such", async () => {
    const text = JSON.stringify(await encryptBackup(secrets, "correct horse battery", ITER));
    await expect(decryptBackup(text, "wrong password!")).rejects.toMatchObject({ kind: "wrong-password" });
  });

  test("a modified header (weaker iterations) breaks decryption instead of weakening it", async () => {
    const file = await encryptBackup(secrets, "correct horse battery", ITER + 1);
    const tampered = JSON.stringify({ ...file, kdf: { ...file.kdf, iterations: ITER } });
    await expect(decryptBackup(tampered, "correct horse battery")).rejects.toBeInstanceOf(BackupError);
  });

  test("short passwords and foreign files are refused", async () => {
    await expect(encryptBackup(secrets, "short", ITER)).rejects.toMatchObject({ kind: "weak-password" });
    expect(() => parseBackup("not json")).toThrow(BackupError);
    expect(() => parseBackup(JSON.stringify({ format: "something-else" }))).toThrow(/not a Halyard backup/);
    expect(() => parseBackup(JSON.stringify({ format: "halyard-vault-backup", version: 1, kdf: { name: "PBKDF2", hash: "SHA-256", iterations: 1000 }, cipher: { name: "AES-GCM" } }))).toThrow(/key derivation/);
  });
});

describe("minutes → ledgers (5 s per ledger)", () => {
  test("converts and rounds up", () => {
    expect(minutesToLedgers(10)).toBe(120);
    expect(minutesToLedgers(1)).toBe(12);
    expect(minutesToLedgers(0.5)).toBe(6);
    expect(minutesToLedgers(0.01)).toBe(1);
    expect(minutesToLedgers(60 * 24)).toBe(17_280);
  });

  test("refuses zero, negative and non-numbers", () => {
    expect(() => minutesToLedgers(0)).toThrow(RangeError);
    expect(() => minutesToLedgers(-5)).toThrow(RangeError);
    expect(() => minutesToLedgers(Number.NaN)).toThrow(RangeError);
  });

  test("formats durations", () => {
    expect(formatDuration(600)).toBe("10 min");
    expect(formatDuration(575)).toBe("9 min 35 s");
    expect(formatDuration(45)).toBe("45 s");
    expect(formatDuration(-3)).toBe("0 s");
    expect(formatDurationLong(86_400)).toBe("24 h");
    expect(formatDurationLong(85_260)).toBe("23 h 41 min");
    expect(formatDurationLong(575)).toBe("9 min 35 s");
    expect(minutesToLedgers(24 * 60)).toBe(17_280);
  });
});

describe("contract error mapping", () => {
  test("each code has its plain-language meaning", () => {
    expect(describeRejection([3221]).title).toBe("Spending limit exceeded");
    expect(describeRejection([15]).title).toBe("Recipient not on the allowlist");
    expect(describeRejection([13]).title).toBe("Muxed or invalid recipient");
    expect(describeRejection([3000]).title).toBe("No such rule: agent revoked");
    expect(Object.keys(CONTRACT_ERRORS).map(Number)).toEqual(expect.arrayContaining([3221, 15, 13, 3000]));
  });

  test("when both policies would refuse, the message names both", () => {
    const ctx = { notListed: true, overLimit: true };
    expect(describeRejection([3221], ctx).title).toBe("Rejected by a policy (limit or allowlist)");
    expect(describeRejection([15], ctx).title).toBe("Rejected by a policy (limit or allowlist)");
    expect(describeRejection([15], { notListed: true, overLimit: false }).title).toBe("Recipient not on the allowlist");
  });

  test("unknown and missing codes still give a message", () => {
    expect(describeRejection([42]).title).toBe("Contract error 42");
    expect(describeRejection([]).title).toBe("Rejected");
  });

  test("network, Friendbot and balance errors read as sentences", () => {
    expect(humanError(new TypeError("Failed to fetch"))).toMatch(/RPC cannot be reached/);
    expect(humanError(new Error("friendbot failed: Request failed with status code 429"))).toMatch(/rate-limiting/);
    expect(humanError(new Error("friendbot failed: bad request"))).toMatch(/did not fund/);
    expect(humanError(new Error("migration failed: FAILED txInsufficientBalance"))).toMatch(/Not enough XLM/);
    expect(humanError(new BackupError("wrong-password", "wrong password, or the backup file was modified"))).toMatch(/wrong password/);
  });
});

describe("allowlist recipients", () => {
  const g = Keypair.random().publicKey();
  const m = encodeMuxedAccountToAddress(encodeMuxedAccount(g, "7"));
  const w = encodeMuxedContractAddress(contract, "42");

  test("classifies G, C, M and W", () => {
    expect(addressKind(g)).toBe("account");
    expect(addressKind(contract)).toBe("contract");
    expect(addressKind(m)).toBe("muxed-account");
    expect(addressKind(w)).toBe("muxed-contract");
    expect(addressKind("GABC")).toBe("invalid");
  });

  test("accepts G and C, refuses M and W", () => {
    expect(parseRecipients(`${g}\n${contract}`)).toEqual({ recipients: [g, contract], errors: [] });
    const r = parseRecipients(`${g}, ${m}\n${w}`);
    expect(r.recipients).toEqual([g]);
    expect(r.errors).toHaveLength(2);
    expect(r.errors[0]).toMatch(/muxed M/);
    expect(r.errors[1]).toMatch(/muxed W/);
  });

  test("refuses duplicates, empty lists and more than 20", () => {
    expect(parseRecipients(`${g}\n${g}`).errors[0]).toMatch(/twice/);
    expect(parseRecipients("  ").errors[0]).toMatch(/at least one/);
    const many = Array.from({ length: MAX_RECIPIENTS + 1 }, () => Keypair.random().publicKey()).join("\n");
    expect(parseRecipients(many).errors.at(-1)).toMatch(/at most 20/);
  });
});
