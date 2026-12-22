import { describe, expect, test } from "vitest";
import { Keypair, StrKey, encodeMuxedAccount, encodeMuxedAccountToAddress, encodeMuxedContractAddress } from "@stellar/stellar-sdk";
import { addressKind, MAX_RECIPIENTS, parseRecipients } from "./address.ts";
import { BackupError, decryptBackup, encryptBackup, parseBackup, type VaultSecrets } from "./backup.ts";
import { CONTRACT_ERRORS, describeRejection, humanError, RULE_EXPIRED } from "./errors.ts";
import { formatDuration, formatDurationLong, hoursToLedgers, minutesToLedgers, parseExpiryHours, validUntilLedger } from "./ledger.ts";
import { panelProgress, PROGRESS_TARGET, type ProgressInput } from "./progress.ts";
import { maxPerPaymentWarning, parseMaxPerPayment } from "./rule-form.ts";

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

  test("REVIEW I-01: more than 10,000,000 PBKDF2 iterations is refused before any key derivation", () => {
    const withIter = (iterations: number) =>
      JSON.stringify({ format: "halyard-vault-backup", version: 1, kdf: { name: "PBKDF2", hash: "SHA-256", iterations }, cipher: { name: "AES-GCM" } });
    expect(() => parseBackup(withIter(10_000_001))).toThrow(/key derivation/);
    expect(() => parseBackup(withIter(2 ** 31))).toThrow(/key derivation/);
    expect(() => parseBackup(withIter(10_000_000))).not.toThrow();
  });
});

describe("rule expiry: hours → ledgers (5 s per ledger)", () => {
  test("blank means no expiry; hours round up to ledgers", () => {
    expect(parseExpiryHours("")).toBeNull();
    expect(parseExpiryHours("   ")).toBeNull();
    expect(parseExpiryHours("1")).toBe(720);
    expect(parseExpiryHours("24")).toBe(17_280);
    expect(parseExpiryHours("0.5")).toBe(360);
    expect(parseExpiryHours(" 2 ")).toBe(1_440);
    expect(hoursToLedgers(0.0001)).toBe(1);
  });

  test("refuses zero, negative, non-numbers and expiries past u32", () => {
    for (const bad of ["0", "-1", "abc", "1e3", "0x10", "1,5"]) expect(() => parseExpiryHours(bad), bad).toThrow(RangeError);
    expect(() => hoursToLedgers(Number.NaN)).toThrow(RangeError);
    expect(() => validUntilLedger(0xffff_ff00, 1_000)).toThrow(RangeError);
    expect(validUntilLedger(6_400_000, 720)).toBe(6_400_720);
  });

  test("an expired rule's 3002 is explained as an expiry", () => {
    expect(describeRejection([3002], { notListed: false, overLimit: false, expired: true })).toBe(RULE_EXPIRED);
    expect(describeRejection([3002], { notListed: false, overLimit: false }).title).toBe("Unvalidated context");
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

  test("max-payment policy codes read as sentences", () => {
    expect(describeRejection([111]).title).toBe("Above the per-payment cap");
    expect(describeRejection([110]).title).toBe("Invalid amount");
    expect(describeRejection([111], { notListed: false, overLimit: false, overMax: true }).title).toBe("Above the per-payment cap");
  });

  test("when two or three policies would refuse, the message names them", () => {
    expect(describeRejection([111], { notListed: true, overLimit: false, overMax: true }).title).toBe("Rejected by a policy (allowlist or per-payment cap)");
    expect(describeRejection([3221], { notListed: false, overLimit: true, overMax: true }).title).toBe("Rejected by a policy (limit or per-payment cap)");
    const all = describeRejection([15], { notListed: true, overLimit: true, overMax: true });
    expect(all.title).toBe("Rejected by a policy (limit, allowlist or per-payment cap)");
    expect(all.detail).toMatch(/^The spending limit, the allowlist and the per-payment cap all refuse this payment; the first policy to run reported 15/);
    expect(describeRejection([3221], { notListed: true, overLimit: true }).detail).toMatch(/^Both the spending limit and the allowlist refuse this payment; the first policy to run reported 3221 \(spending limit exceeded\)/);
  });

  test("unknown and missing codes still give a message", () => {
    expect(describeRejection([42]).title).toBe("Contract error 42");
    expect(describeRejection([]).title).toBe("Rejected");
  });

  test("REVIEW R-12: an error the RPC answers with is a plain object in the Stellar SDK, not an Error", () => {
    const text = humanError({ code: -32603, message: "internal error" });
    expect(text).toMatch(/RPC answered with an error.*Try again/);
    expect(text).toContain("internal error");
    expect(humanError({ odd: 1 })).not.toContain("[object");
    expect(humanError(new Error("Total fee (baseFee * operations + resourceFee) exceeds the maximum uint32 value (4294967295). Got 5000000100."))).toMatch(/storage price.*Nothing was sent/);
  });
  test("network, Friendbot and balance errors read as sentences", () => {
    expect(humanError(new TypeError("Failed to fetch"))).toMatch(/RPC cannot be reached/);
    expect(humanError(new Error("friendbot failed: Request failed with status code 429"))).toMatch(/rate-limiting/);
    expect(humanError(new Error("friendbot failed: bad request"))).toMatch(/did not fund/);
    expect(humanError(new Error("migration failed: FAILED txInsufficientBalance"))).toMatch(/Not enough XLM/);
    expect(humanError(new Error("migration failed: REJECTED_BY_RPC txInsufficientFee"))).toMatch(/network is busy/);
    expect(humanError(new Error("migration failed: NOT_FOUND ?"))).toMatch(/did not confirm this step in time/);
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

describe("panel progress", () => {
  const none: ProgressInput = { vault: false, funded: false, demo: false, granted: false, ruleActive: false, ran: false };
  const view = (i: ProgressInput) => panelProgress(i).map((s) => `${s.n}${s.done ? "✓" : s.current ? ">" : "-"}`).join(" ");

  test("five steps in order, the first not-done step is current", () => {
    const steps = panelProgress(none);
    expect(steps.map((s) => s.label)).toEqual(["Create vault", "Migrate", "Grant agent", "Run agent", "Revoke"]);
    expect(view(none)).toBe("1> 2- 3- 4- 5-");
    expect(steps.filter((s) => s.target !== null).map((s) => s.target)).toEqual([PROGRESS_TARGET.create]);
  });

  test("follows the demo from vault to revoke", () => {
    const vault = { ...none, vault: true };
    expect(view(vault)).toBe("1✓ 2> 3- 4- 5-");
    const funded = { ...vault, funded: true };
    expect(view(funded)).toBe("1✓ 2✓ 3> 4- 5-");
    expect(panelProgress(funded)[2].target).toBe(PROGRESS_TARGET.demo);
    const demo = { ...funded, demo: true };
    expect(panelProgress(demo)[2].target).toBe(PROGRESS_TARGET.grant);
    const granted = { ...demo, granted: true, ruleActive: true };
    expect(view(granted)).toBe("1✓ 2✓ 3✓ 4> 5-");
    expect(panelProgress(granted)[3].target).toBe(PROGRESS_TARGET.run);
    const ran = { ...granted, ran: true };
    expect(view(ran)).toBe("1✓ 2✓ 3✓ 4✓ 5>");
    expect(view({ ...ran, ruleActive: false })).toBe("1✓ 2✓ 3✓ 4✓ 5✓");
  });

  test("a revoke without a run leaves Run agent as the next step; no rule means nothing to revoke", () => {
    expect(view({ ...none, vault: true, funded: true, demo: true, granted: true, ruleActive: false })).toBe("1✓ 2✓ 3✓ 4> 5✓");
    expect(view({ ...none, vault: true, demo: true })).toBe("1✓ 2> 3- 4- 5-");
    expect(panelProgress({ ...none, ran: true, granted: true })[3].done).toBe(false);
  });
});

describe("max per payment field", () => {
  test("blank = no cap, otherwise stroops", () => {
    expect(parseMaxPerPayment("")).toBeNull();
    expect(parseMaxPerPayment("  ")).toBeNull();
    expect(parseMaxPerPayment("10")).toBe(100_000_000n);
    expect(parseMaxPerPayment("0.0000001")).toBe(1n);
  });

  test("anything else is refused", () => {
    for (const bad of ["0", "-1", "1.00000001", "abc", "1e3", "1,5"]) expect(() => parseMaxPerPayment(bad), bad).toThrow(RangeError);
  });

  test("warns when the cap is above the budget per window", () => {
    expect(maxPerPaymentWarning(500_000_000n, 600_000_000n)).toMatch(/larger than the budget per window/);
    expect(maxPerPaymentWarning(500_000_000n, 500_000_000n)).toBeNull();
    expect(maxPerPaymentWarning(500_000_000n, 1n)).toBeNull();
    expect(maxPerPaymentWarning(500_000_000n, null)).toBeNull();
    expect(maxPerPaymentWarning(null, 1n)).toBeNull();
  });
});
