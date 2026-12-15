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

/** Whole or decimal XLM ("12.5") to stroops. */
export function xlm(amount: string | number): bigint {
  const [whole, frac = ""] = String(amount).split(".");
  if (frac.length > 7) throw new RangeError("XLM has 7 decimals");
  return BigInt(whole) * STROOPS_PER_XLM + BigInt(frac.padEnd(7, "0") || "0");
}

/** Stroops to an XLM string with up to 7 decimals. */
export function formatXlm(stroops: bigint): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / STROOPS_PER_XLM;
  const frac = (abs % STROOPS_PER_XLM).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}
