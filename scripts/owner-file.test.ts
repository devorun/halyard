// owner.json (scripts/owner-file.ts), offline: npm run test:mcp
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { PassThrough, Readable } from "node:stream";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { BackupError, decryptBackup, parseBackup } from "../app/src/lib/backup.ts";
import { askHidden, askNewPassword, openOwnerFile, passwordFromStdin, saveOwnerFile, type OwnerSecrets, type TerminalInput } from "./owner-file.ts";

const dir = mkdtempSync(`${tmpdir()}/halyard-owner-`);
after(() => rmSync(dir, { recursive: true, force: true }));

const PASSWORD = "correct horse Şifre 1";
const C = "CA25T3SKBMPMIZSIFIY7GFKZXBFM4YHYSB4XCXCJ6V7EH3GKWDSEXN5G";
const secret = () => Keypair.random().secret();
const secrets: OwnerSecrets = {
  network: "testnet",
  ownerSeed: "5a".repeat(32),
  payerSecret: secret(),
  account: C,
  contracts: { mldsaVerifier: C, ed25519Verifier: C, spendingLimitPolicy: C, allowlistPolicy: C },
  recipientSecrets: { A: secret(), B: secret(), C: secret() },
};
const never = async (): Promise<string> => assert.fail("the password must not be asked for");
const path = `${dir}/owner.json`;
await saveOwnerFile(path, secrets, PASSWORD);
const text = readFileSync(path, "utf8");
let n = 0;
const damaged = (content: string): string => {
  const p = `${dir}/damaged-${++n}.json`;
  writeFileSync(p, content);
  return p;
};

test("owner.json: no key and no password in the file, mode 0600, the panel's parameters, never overwritten", async () => {
  for (const s of [secrets.ownerSeed, secrets.payerSecret, ...Object.values(secrets.recipientSecrets!), PASSWORD, C]) assert.ok(!text.includes(s));
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const f = parseBackup(text);
  assert.deepEqual([f.format, f.version, f.kdf.name, f.kdf.hash, f.kdf.iterations, f.cipher.name], ["halyard-vault-backup", 1, "PBKDF2", "SHA-256", 600_000, "AES-GCM"]);
  await assert.rejects(saveOwnerFile(path, secrets, PASSWORD), /EEXIST/);
  await assert.rejects(saveOwnerFile(`${dir}/short.json`, secrets, "short"), { kind: "weak-password" });
});

test("owner.json: the right password opens it, here and with the panel's own function", async () => {
  assert.deepEqual(await openOwnerFile(path, async () => PASSWORD), { ownerSeed: secrets.ownerSeed, payerSecret: secrets.payerSecret, account: C, encrypted: true });
  assert.deepEqual(await decryptBackup(text, PASSWORD), secrets);
});

test("owner.json: a wrong password is refused and quoted nowhere", async () => {
  await assert.rejects(openOwnerFile(path, async () => "correct horse Şifre 2"), (e: BackupError) => e.kind === "wrong-password" && !e.message.includes("horse"));
});

test("owner.json: a damaged file is refused", async () => {
  const f = JSON.parse(text);
  // Not a backup at all: reported before the password is asked for.
  for (const bad of ["", "not json", "null", text.slice(0, text.length / 2), "{}", JSON.stringify({ ...f, version: 2 }), JSON.stringify({ ...f, kdf: { ...f.kdf, iterations: 1 } })]) {
    await assert.rejects(openOwnerFile(damaged(bad), never), { kind: "bad-file" });
  }
  // Looks like one, but a part was changed: the right password no longer opens it.
  const flip = (b64: string) => (b64[0] === "A" ? "B" : "A") + b64.slice(1);
  for (const bad of [{ ...f, ciphertext: flip(f.ciphertext) }, { ...f, cipher: { ...f.cipher, iv: flip(f.cipher.iv) } }, { ...f, kdf: { ...f.kdf, salt: flip(f.kdf.salt) } }, { ...f, kdf: { ...f.kdf, iterations: 600_001 } }]) {
    await assert.rejects(openOwnerFile(damaged(JSON.stringify(bad)), async () => PASSWORD), { kind: "wrong-password" });
  }
});

test("owner.json from before the encryption still opens, without a password", async () => {
  const old = damaged(JSON.stringify({ network: "testnet", ownerMlDsa65Seed: secrets.ownerSeed, ownerFeePayerSecret: secrets.payerSecret, recipientSecrets: {} }));
  assert.deepEqual(await openOwnerFile(old, never), { ownerSeed: secrets.ownerSeed, payerSecret: secrets.payerSecret, account: null, encrypted: false });
});

/** A terminal that types `lines`, one after each question. */
function fakeTerminal(lines: string[]) {
  const input = new PassThrough() as PassThrough & { isTTY: boolean; setRawMode: (on: boolean) => void };
  const raw: boolean[] = [];
  let shown = "";
  input.isTTY = true;
  input.setRawMode = (on) => void raw.push(on);
  const output = {
    write(t: string) {
      shown += t;
      if (t.endsWith(": ")) for (const part of lines.shift()!.split("|")) setImmediate(() => input.write(part));
    },
  };
  return { t: { input: input as TerminalInput, output }, raw, shown: () => shown };
}

test("password prompt: nothing typed is shown, keys work, raw mode ends", async () => {
  const f = fakeTerminal(["corretc\x7f\x7f|ct horse|\x1b[A|!\r"]);
  assert.equal(await askHidden("Password: ", f.t), "correct horse!");
  assert.equal(f.shown(), "Password: \n");
  assert.deepEqual(f.raw, [true, false]);
  const c = fakeTerminal(["secret\x03"]);
  await assert.rejects(askHidden("Password: ", c.t), /^Error: cancelled$/);
  assert.deepEqual(c.raw, [true, false]);
});

test("a new password is asked twice, again when short or different", async () => {
  const f = fakeTerminal(["short\r", "long enough 1\r", "long enough 2\r", `${PASSWORD}\r`, `${PASSWORD}\r`]);
  assert.equal(await askNewPassword(f.t), PASSWORD);
  assert.match(f.shown(), /Too short[\s\S]*not the same/);
  assert.ok(!/long enough \d|horse/.test(f.shown()));
});

test("--password-stdin takes the first line; without it and without a terminal nothing starts", async () => {
  assert.equal(await passwordFromStdin(Readable.from([Buffer.from(`${PASSWORD}\r\nrest`)]) as TerminalInput), PASSWORD);
  await assert.rejects(passwordFromStdin(Readable.from([]) as TerminalInput), /no password on standard input/);
  await assert.rejects(passwordFromStdin(fakeTerminal([]).t.input), /needs the password piped in/);
  const run = (args: string[], input: string) => spawnSync(process.execPath, [fileURLToPath(new URL("./mcp-setup.ts", import.meta.url)), ...args], { input, encoding: "utf8" });
  const r = run(["setup"], `${PASSWORD}\n`);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /there is none here/);
  assert.equal(r.stdout, "");
  assert.ok(!r.stderr.includes("horse"));
  assert.match(run(["setup", PASSWORD], "").stderr, /^\s*usage: /); // no password as an argument
});

test("REVIEW R-09: a password that is too short is refused as it is read, before anything is created", async () => {
  await assert.rejects(passwordFromStdin(Readable.from([Buffer.from("short\n")]) as unknown as TerminalInput, 10), /at least 10 characters/);
  assert.equal(await passwordFromStdin(Readable.from([Buffer.from("long enough\n")]) as unknown as TerminalInput, 10), "long enough");
});
