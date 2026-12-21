// The Stellar Wallets Kit modules the panel offers (own chunk, loaded after "Connect wallet"). Only browser
// extensions that report their network; no popup, iframe or WalletConnect module, and not the kit's own modal
// (it would need CSP exceptions). Reasons per wallet: docs/SPIKE.md, section 12.
import { BitgetModule } from "@creit.tech/stellar-wallets-kit/modules/bitget";
import { FordefiModule } from "@creit.tech/stellar-wallets-kit/modules/fordefi";
import { KleverModule } from "@creit.tech/stellar-wallets-kit/modules/klever";
import { VarialModule } from "@creit.tech/stellar-wallets-kit/modules/varial";
import type { WalletModule } from "./wallet.ts";

export interface WalletOption {
  readonly module: WalletModule;
  readonly installed: boolean;
}

/** The supported wallets, with the ones found in this browser marked. */
export async function findWallets(): Promise<WalletOption[]> {
  // Created per call: the Bitget module looks for its extension in the constructor.
  const modules: WalletModule[] = [new VarialModule(), new FordefiModule(), new KleverModule(), new BitgetModule()];
  return Promise.all(
    modules.map(async (module) => {
      const timeout = new Promise<boolean>((r) => setTimeout(() => r(false), 2500));
      const installed = await Promise.race([module.isAvailable(), timeout]).catch(() => false);
      return { module, installed };
    }),
  );
}
