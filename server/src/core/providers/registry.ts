import type { ProviderDescriptor } from "@fuegolab/shared/provider";
import { PI_DESCRIPTOR, PiSessionHost, type PiSessionHostOptions } from "./pi/adapter";
import type { ProviderHost } from "./types";

/**
 * Il registro dei provider (ticket `155`): **un id → un descriptor + la sua host**.
 *
 * Qui il Core nomina i runtime che sa montare, in un posto solo. L'id si legge
 * dall'ambiente (`AGENT_PROVIDER`, default `"pi"`); un valore sconosciuto **ferma l'avvio**
 * con un messaggio esplicito, invece di fallire a metà turno su una chat dell'utente.
 *
 * Perché non `LLM_PROVIDER`: quella variabile è il provider **del modello** (`opencode-go`,
 * `deepseek-v4.1-flash`), roba che vive dentro Pi e che l'adapter gli passa. Sono due
 * domande diverse — «chi esegue l'agente» e «quale modello risponde» — e confonderle
 * avrebbe rotto la risoluzione del modello al primo avvio.
 */
export type KnownProviderId = ProviderDescriptor["id"];

/** Gli id montabili oggi. Aggiungerne uno = un adapter in più, non un `if` in più. */
export const KNOWN_PROVIDER_IDS: readonly KnownProviderId[] = ["pi"];

/**
 * Le opzioni di costruzione dell'host. Con un solo provider sono quelle di Pi: il giorno in
 * cui ce ne sarà un secondo, questa è la riga da generalizzare (e il resto del Core non
 * cambia, perché non la nomina).
 */
export type ProviderHostOptions = PiSessionHostOptions;

export class UnknownProviderError extends Error {
  readonly code = "UNKNOWN_PROVIDER" as const;
  readonly providerId: string;
  readonly known: readonly string[];

  constructor(providerId: string, known: readonly string[]) {
    super(
      `Provider degli agenti sconosciuto: "${providerId}". Valori ammessi (AGENT_PROVIDER): ${known.join(", ")}.`,
    );
    this.name = "UnknownProviderError";
    this.providerId = providerId;
    this.known = known;
  }
}

export interface ResolvedProvider {
  readonly descriptor: ProviderDescriptor;
  /** Costruisce l'host del turno. Il Core lo riceve già tipato come `ProviderHost`. */
  createHost(options: ProviderHostOptions): ProviderHost;
}

const PROVIDERS: Record<KnownProviderId, ResolvedProvider> = {
  pi: {
    descriptor: PI_DESCRIPTOR,
    createHost: (options) => new PiSessionHost(options),
  },
};

/**
 * Risolve il provider da configurazione. `undefined`/vuoto → `"pi"`: il default è
 * esplicito qui, non in tre `?? "pi"` sparsi.
 *
 * Fail-fast: chi chiama (`createCore`) costruisce l'host **dopo** questa riga, quindi un
 * `AGENT_PROVIDER` sbagliato non arriva al primo messaggio dell'utente.
 */
export function resolveProvider(raw: string | undefined): ResolvedProvider {
  const id = (raw ?? "").trim() || "pi";
  if (!(id in PROVIDERS)) {
    throw new UnknownProviderError(id, KNOWN_PROVIDER_IDS);
  }
  return PROVIDERS[id as KnownProviderId];
}

/** Solo il descriptor (diagnostica, test, futura superficie `/api/provider`). */
export function resolveProviderDescriptor(raw: string | undefined): ProviderDescriptor {
  return resolveProvider(raw).descriptor;
}
