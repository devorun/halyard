// owner.json of `npm run mcp:setup`: the owner's key, encrypted with a password. It is the panel's backup file
// (app/src/lib/backup.ts: PBKDF2-SHA256 with 600,000 iterations, AES-256-GCM), so the panel can open it too.
//
// The password is asked for on the terminal and not shown. It is never printed, stored or taken from an argument or an
// environment variable. Without a terminal the scripts stop, unless they are started with `--password-stdin`: then the
// password is the first line of standard input (tests and automation; whoever feeds it in must keep it safe).
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { MIN_PASSWORD_LENGTH, decryptBackup, encryptBackup, parseBackup, type VaultSecrets } from "../app/src/lib/backup.ts";

/** The panel ignores the extra field: these are test accounts that `mcp:setup` made. */
export type OwnerSecrets = VaultSecrets & { readonly recipientSecrets?: Record<"A" | "B" | "C", string> };

/** What the prompt needs from process.stdin; a test passes its own. */
export type TerminalInput = NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?: (on: boolean) => unknown };
export interface Terminal {
  readonly input: TerminalInput;
  readonly output: { write(text: string): unknown };
}
const terminal: Terminal = { input: process.stdin, output: process.stderr };

/** Asks one question on the terminal and does not echo the answer, not even its length. */
export function askHidden(question: string, { input, output }: Terminal = terminal): Promise<string> {
  if (!input.isTTY || !input.setRawMode) {
    throw new Error("the owner password is asked for on a terminal, and there is none here: run this command yourself in a terminal window (for tests and automation: --password-stdin)");
  }
  return new Promise((resolve, reject) => {
    const decoder = new StringDecoder("utf8");
    let typed: string[] = [];
    const finish = (settle: () => void) => {
      input.off("data", onData);
      input.off("end", onEnd);
      input.setRawMode!(false);
      input.pause();
      output.write("\n");
      settle();
    };
    const cancel = () => finish(() => reject(new Error("cancelled")));
    const onEnd = () => cancel();
    const onData = (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : decoder.write(chunk);
      if (text.startsWith("\x1b")) return; // arrow and function keys
      for (const ch of text) {
        if (ch === "\r" || ch === "\n") return finish(() => resolve(typed.join("")));
        if (ch === "\x03" || ch === "\x04") return cancel(); // Ctrl+C, Ctrl+D
        if (ch === "\x7f" || ch === "\b") typed.pop();
        else if (ch === "\x15") typed = []; // Ctrl+U
        else if (ch >= " ") typed.push(ch);
      }
    };
    input.setRawMode!(true); // before the question: nothing typed after it can be echoed
    input.on("data", onData);
    input.on("end", onEnd);
    input.resume();
    output.write(question);
  });
}

/** The first line of standard input, for `--password-stdin`. `minLength` is for a new password. */
export async function passwordFromStdin(input: TerminalInput = process.stdin, minLength = 1): Promise<string> {
  if (input.isTTY) throw new Error("--password-stdin needs the password piped in; leave it out to be asked on the terminal");
  const chunks: Buffer[] = [];
  for await (const c of input) chunks.push(Buffer.from(c as Buffer));
  const line = Buffer.concat(chunks).toString("utf8").split(/\r?\n/, 1)[0];
  if (!line) throw new Error("--password-stdin: no password on standard input");
  if (line.length < minLength) throw new Error(`--password-stdin: use a password of at least ${minLength} characters`);
  return line;
}

/** A new password, asked twice. */
export async function askNewPassword(t: Terminal = terminal): Promise<string> {
  t.output.write("Choose a password for the owner key. It encrypts owner.json and cannot be recovered.\n");
  for (;;) {
    const password = await askHidden(`Password (at least ${MIN_PASSWORD_LENGTH} characters, not shown): `, t);
    if (password.length < MIN_PASSWORD_LENGTH) t.output.write("Too short.\n");
    else if ((await askHidden("The same password again: ", t)) !== password) t.output.write("The two were not the same.\n");
    else return password;
  }
}

/** Writes the encrypted file, mode 0600; never overwrites. */
export async function saveOwnerFile(path: string, secrets: OwnerSecrets, password: string): Promise<void> {
  const file = await encryptBackup(secrets, password);
  writeFileSync(path, JSON.stringify(file, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  chmodSync(path, 0o600);
}

/** Up to 2026-12-22 `mcp:setup` wrote the owner's key unencrypted. Such a file still works for `mcp:revoke`. */
interface PlainOwnerFile {
  network: "testnet";
  ownerMlDsa65Seed: string;
  ownerFeePayerSecret: string;
}

export interface OwnerKeys {
  readonly ownerSeed: string;
  readonly payerSecret: string;
  /** null: a file from before the encryption, which does not name its vault. */
  readonly account: string | null;
  readonly encrypted: boolean;
}

/** Opens owner.json; `password` is only called when the file is encrypted. Errors never quote the file. */
export async function openOwnerFile(path: string, password: () => Promise<string>): Promise<OwnerKeys> {
  const text = readFileSync(path, "utf8");
  let plain: Partial<PlainOwnerFile> | null = null;
  try {
    plain = JSON.parse(text) as Partial<PlainOwnerFile> | null;
  } catch {
    // parseBackup below reports it
  }
  if (typeof plain?.ownerMlDsa65Seed === "string" && typeof plain.ownerFeePayerSecret === "string" && plain.network === "testnet") {
    return { ownerSeed: plain.ownerMlDsa65Seed, payerSecret: plain.ownerFeePayerSecret, account: null, encrypted: false };
  }
  parseBackup(text); // a damaged file is reported before the password is asked for
  const s = await decryptBackup(text, await password());
  return { ownerSeed: s.ownerSeed, payerSecret: s.payerSecret, account: s.account, encrypted: true };
}
