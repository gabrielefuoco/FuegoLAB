import type { CompactionReason } from "./sse";

/**
 * Il confine fra Core e provider (ticket `155`).
 *
 * Questo file è **solo vocabolario**: nessun import di Pi, del DB, di React o di Node.
 * La guardia è un test (`server/src/core/providers/__tests__/boundary.test.ts`) che legge
 * i sorgenti: il giorno in cui il pacchetto del provider cambia nome, il Core non se ne
 * accorge.
 *
 * Le tre idee, e perché sono queste:
 *
 * 1. **Le differenze fra provider sono dati, non `if`.** `ProviderDescriptor` dichiara le
 *    capability; il Core legge un valore. Un ramo `if (provider.id === "…")` nel percorso
 *    del turno è la prova che il confine è nel posto sbagliato.
 * 2. **Il provider non scrive stato dell'interfaccia.** L'adapter emette `ProviderEvent`
 *    tipizzati e non conosce SSE: il writer SSE è del Core.
 * 3. **Il vocabolario degli eventi è chiuso.** `PROVIDER_EVENT_TYPES` è il registro
 *    esaustivo: aggiungere una variante a `ProviderEvent` e dimenticarla qui non compila.
 *    Un evento nuovo è un atto deliberato (versione del protocollo), non una riga.
 */

/** Gli id ammessi. Oggi uno: `"pi"` (Pi SDK). Un secondo runtime è un ticket. */
export type ProviderId = "pi";

/**
 * Cosa il provider sa fare, dichiarato una volta e letto dal Core.
 *
 * - `compaction: "native"` → il provider compatta da sé (Pi, ticket `147`) e il Core non
 *   ha un ramo "se non è nativa". `"turn-event"` = la compaction è un evento del turno che
 *   il Core deve gestire.
 * - `steer: "native"` → esiste un `steer()` che entra nel turno vivo; `"queued"` = il
 *   messaggio aspetta la fine del turno.
 * - `concurrentTurns` → `true` se una **singola sessione** può reggere due turni insieme.
 *   Il tetto globale ai turni (`maxConcurrentTurns`) è una politica del Core, non del
 *   provider.
 * - `sandboxedCommands` → i comandi dell'agente girano confinati (officina). Come
 *   applicarlo è dell'adapter: la **policy** è del Core.
 */
export interface ProviderCapabilities {
  compaction: "native" | "turn-event";
  steer: "native" | "queued";
  concurrentTurns: boolean;
  sandboxedCommands: boolean;
}

/** Le varianti di `ProviderEvent`, come tipo. */
export type ProviderEventType =
  | "thinking_start"
  | "thinking_delta"
  | "thinking_end"
  | "text_delta"
  | "tool_start"
  | "tool_end"
  | "compaction_start"
  | "compaction_end"
  | "turn_settled";

/**
 * Ciò che un provider racconta durante un turno. Forma normalizzata: è l'unica cosa che il
 * Core vede, quindi qui non c'è **niente** che appartenga a un vendor.
 *
 * `tool_start` porta il nome, non l'etichetta: la copy dell'interfaccia è del Core
 * (`CORE_TOOL_LABELS` + le etichette dei plugin). `turn_settled` è la fine del turno
 * (per Pi: `agent_settled`, cioè *prompt accettato* ≠ *turno finito*).
 */
export type ProviderEvent =
  | { type: "thinking_start" }
  | { type: "thinking_delta"; delta: string }
  | { type: "thinking_end"; content?: string }
  | { type: "text_delta"; delta: string }
  | { type: "tool_start"; toolCallId: string; toolName: string }
  | { type: "tool_end"; toolCallId: string; toolName: string; ok: boolean }
  | { type: "compaction_start"; reason: CompactionReason }
  | {
      type: "compaction_end";
      reason: CompactionReason;
      tokensBefore: number | null;
      tokensAfter: number | null;
      aborted: boolean;
      /** Overflow del provider: il turno riprova. Non è un secondo `turn_end`. */
      willRetry: boolean;
      errorMessage?: string;
    }
  | { type: "turn_settled"; aborted: boolean };

/**
 * Registro esaustivo degli eventi (stessa difesa di `SSE_EVENT_MAP`): il tipo
 * `Record<ProviderEventType, true>` non lascia aggiungere una variante senza dichiararla.
 */
export const PROVIDER_EVENT_TYPES: Record<ProviderEventType, true> = {
  thinking_start: true,
  thinking_delta: true,
  thinking_end: true,
  text_delta: true,
  tool_start: true,
  tool_end: true,
  compaction_start: true,
  compaction_end: true,
  turn_settled: true,
};

/** L'identità di un provider, come dato: si legge, non si indovina. */
export interface ProviderDescriptor {
  id: ProviderId;
  capabilities: ProviderCapabilities;
  /** Gli eventi che questo adapter può emettere, dalla lista chiusa qui sopra. */
  events: readonly ProviderEventType[];
}

/** Esito di uno `steer()`: `"queued"` quando entrerà al prossimo turno utile. */
export type SteerDisposition = "queued" | "handled";

/** Com'è andato un turno, dal punto di vista di chi l'ha chiesto. */
export interface TurnOutcome {
  timedOut: boolean;
  aborted: boolean;
  /** Il testo dell'assistente al momento della chiusura (anche parziale). */
  partialText?: string | undefined;
}

export interface RunTurnInput {
  text: string;
  /** Budget del turno; il default lo decide l'host (`DEFAULT_TURN_TIMEOUT_MS`). */
  timeoutMs?: number;
  /** Chiamata quando il budget scade, prima dell'`abort()`. */
  onTimeout?: () => void;
  /**
   * Consegna il testo come **messaggio custom dell'host** (in Pi `role:"custom"`,
   * persistito come `custom_message`, non un input umano) invece che come prompt utente.
   * Il valore identifica il tipo di evento (es. `fuegolab.wake`).
   */
  customType?: string;
}

/**
 * La sessione di **un** turno. Nasce quando il turno apre e muore con `dispose()`: niente
 * pool, niente sessioni oziose. Il Core usa solo questa superficie — e non sa chi c'è
 * sotto.
 */
export interface ProviderSession {
  /** Eventi del turno, già normalizzati. Ritorna la disiscrizione. */
  subscribe(listener: (event: ProviderEvent) => void): () => void;
  runTurn(input: RunTurnInput): Promise<TurnOutcome>;
  steer(text: string): Promise<SteerDisposition>;
  abort(): Promise<void>;
  /**
   * `/compact [istruzioni]`: valido quando `capabilities.compaction === "native"`.
   * Gli esiti arrivano come `compaction_start`/`compaction_end` su `subscribe`.
   */
  compact(instructions?: string): Promise<void>;
  /** Token di contesto in uso (null se il provider non lo sa dire). */
  contextTokens(): number | null;
  /** Ultimo testo dell'assistente (null se non ha ancora scritto niente). */
  assistantText(): string | null;
  /** I tool effettivamente attivi: serve all'invariante di superficie del turno. */
  getActiveToolNames(): string[];
  /** Stato della compaction nativa, quando `capabilities.compaction === "native"`. */
  readonly autoCompactionEnabled: boolean;
  /** `true` dopo `dispose()`: la sessione è chiusa e non si riapre. */
  readonly disposed: boolean;
  dispose(): void;
}

/**
 * L'adapter: un descriptor (dati) e l'apertura di una sessione (codice).
 *
 * `TOpen` è l'input di apertura, che è **del Core** (utente, app, agente, chat, turno):
 * il contratto resta qui, il tipo concreto lo specializza il server. È il punto in cui
 * aggiungere un provider è «un adapter in più», non una riscrittura.
 */
export interface ProviderAdapter<TOpen = unknown> {
  readonly descriptor: ProviderDescriptor;
  openSession(input: TOpen): Promise<ProviderSession>;
}
