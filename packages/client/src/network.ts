// Network settings. Halyard runs on Stellar testnet only: any other passphrase is refused.
export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

export interface NetworkConfig {
  readonly rpcUrl: string;
  readonly passphrase: string;
  readonly friendbotUrl: string;
  readonly horizonUrl: string;
}

/** Reads STELLAR_RPC_URL, STELLAR_NETWORK_PASSPHRASE, FRIENDBOT_URL and HORIZON_URL, with testnet defaults. */
export function testnetConfig(env: Readonly<Record<string, string | undefined>> = processEnv()): NetworkConfig {
  const passphrase = env.STELLAR_NETWORK_PASSPHRASE || TESTNET_PASSPHRASE;
  if (passphrase !== TESTNET_PASSPHRASE) throw new Error("Halyard is testnet only: STELLAR_NETWORK_PASSPHRASE must be the testnet passphrase");
  if (env.STELLAR_NETWORK && env.STELLAR_NETWORK !== "testnet") throw new Error("Halyard is testnet only: STELLAR_NETWORK must be 'testnet'");
  return {
    rpcUrl: env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org",
    passphrase,
    friendbotUrl: env.FRIENDBOT_URL || "https://friendbot.stellar.org",
    horizonUrl: env.HORIZON_URL || "https://horizon-testnet.stellar.org",
  };
}

function processEnv(): Record<string, string | undefined> {
  return (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
}

export const explorer = {
  tx: (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
  contract: (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`,
  account: (id: string) => `https://stellar.expert/explorer/testnet/account/${id}`,
};

export const STROOPS_PER_XLM = 10_000_000n;

const XLM_AMOUNT = /^(\d+)(?:\.(\d+))?$/;

/**
 * A positive XLM amount ("12.5", "0.0000001", or a whole number) to stroops. Strict: only plain
 * decimal digits with at most 7 decimals; signs, spaces, exponents, hex / binary / octal, an
 * empty string and zero are refused with a RangeError.
 */
export function xlm(amount: string | number): bigint {
  return tokenAmount(amount, "XLM");
}

/** xlm() for any Stellar asset (they all have 7 decimals); `code` is only used in the error texts. */
export function tokenAmount(amount: string | number, code: string): bigint {
  if (typeof amount === "number" && !Number.isSafeInteger(amount)) throw new RangeError(`${code} amount: pass decimals as a string`);
  const m = XLM_AMOUNT.exec(String(amount));
  if (!m) throw new RangeError(`${code} amount must be a positive decimal number such as 12.5`);
  const [, whole, frac = ""] = m;
  if (frac.length > 7) throw new RangeError(`${code} has at most 7 decimals`);
  const units = BigInt(whole) * STROOPS_PER_XLM + BigInt(frac.padEnd(7, "0"));
  if (units <= 0n) throw new RangeError(`${code} amount must be more than 0`);
  return units;
}

/** Stroops to an XLM string with up to 7 decimals. */
export function formatXlm(stroops: bigint): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / STROOPS_PER_XLM;
  const frac = (abs % STROOPS_PER_XLM).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}
