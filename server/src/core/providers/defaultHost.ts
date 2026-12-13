import type { ProviderHost } from "./types";

/**
 * L'host "di default" del processo (ticket `155`): quello che gli accessi legacy usano
 * quando le dipendenze non sono iniettate.
 *
 * Vive nel **Core** e non nell'adapter, perché è una decisione di composizione: quale
 * provider gira lo dice `createCore` (`providers/registry.ts`), non Pi. Il tipo è
 * `ProviderHost`, quindi questo file non conosce nessun vendor.
 */
let defaultHost: ProviderHost | null = null;

/** Lo chiama `createCore`; passare `null` per rimuoverlo (shutdown). */
export function setDefaultProviderHost(host: ProviderHost | null): void {
  defaultHost = host;
}

export function getDefaultProviderHost(): ProviderHost {
  if (!defaultHost) {
    throw new Error(
      "[core/providers] Session host di default non inizializzato: " +
        "usa `createCore(config)` oppure passa `sessionHost` esplicitamente.",
    );
  }
  return defaultHost;
}
