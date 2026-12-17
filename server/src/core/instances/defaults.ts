import type { PluginDefaultRoutine } from "../registry/types";

/**
 * Istanze di default dichiarate dalle app (ticket 170).
 *
 * Qui c'è la copia lato **server** di ciò che i manifest web dichiarano in
 * `PluginMeta.defaultInstanceName`: il server non importa React/manifest web nella
 * migration, ma ha bisogno degli stessi nomi e degli stessi agenti per creare
 * l'istanza di default di ogni utente esistente. Libri → «La mia libreria» (un solo
 * agente, il Bibliotecario), Fitness → «Palestra» (Coach e Nutrizionista), Briefing →
 * «Il mio briefing» (Curatore), Media → «I miei media» (Curatore, Video e Musica). Le app
 * che non compaiono qui non hanno istanza di default: il rail parte vuoto (Viaggi, Studio).
 * I plugin **nuovi** non si aggiungono qui: dichiarano `defaultInstanceName` nel loro
 * manifest web (per la cornice) e in `defineBackendApp` (per il server). `createCore`
 * registra quelle dichiarazioni sul database del core
 * (`registerPluginDefaultInstances`), così un plugin dichiara la sua istanza di default
 * senza toccare `server/src/core/`. Il catalogo qui sotto resta la lista storica
 * (Libri, Fitness, Briefing, Media) e vale come ripiego per test e CLI senza core.
 */

export interface DefaultInstanceDefinition {
  readonly appId: string;
  readonly name: string;
  readonly agents: readonly { readonly agentId: string; readonly sort: number }[];
  /**
   * La routine di default dell'istanza (ticket 186): la **stessa** che il plugin dichiara
   * nel suo contratto (`briefingBackendApp.defaultRoutine`), qui in copia server-side perché
   * `ensureDefaultInstance` non importa il registro dei plugin (ciclo). Il test
   * `routines/__tests__/defaults.test.ts` verifica che le due non divergano.
   */
  readonly routine?: Omit<PluginDefaultRoutine, "beforeRun">;
}

export const DEFAULT_INSTANCE_DEFINITIONS: readonly DefaultInstanceDefinition[] = [
  {
    appId: "books",
    name: "La mia libreria",
    agents: [{ agentId: "librarian", sort: 0 }],
  },
  {
    appId: "fitness",
    name: "Palestra",
    agents: [
      { agentId: "gym-coach", sort: 0 },
      { agentId: "dietitian", sort: 1 },
    ],
  },
  {
    appId: "briefing",
    name: "Il mio briefing",
    agents: [{ agentId: "curator", sort: 0 }],
    routine: {
      agentId: "curator",
      name: "Briefing delle 06:00",
      instruction: "Scrivi il briefing di oggi",
      triggerKind: "schedule",
      cron: "0 6 * * *",
      timezone: "Europe/Rome",
    },
  },
  {
    appId: "media",
    name: "I miei media",
    agents: [
      { agentId: "curator", sort: 0 },
      { agentId: "video", sort: 1 },
      { agentId: "musica", sort: 2 },
    ],
  },
];

/**
 * Dichiarazione di un'istanza di default fatta da un **plugin** (ticket 180):
 * `defineBackendApp({ defaultInstanceName: "…" })` più gli agenti dichiarati.
 */
export interface PluginDefaultInstanceDeclaration {
  readonly id: string;
  readonly defaultInstanceName?: string;
  readonly agents: Record<string, unknown>;
}

/**
 * Catalogo delle dichiarazioni dei plugin, **per singolo database**: due core (o due test)
 * nello stesso processo non si vedono. La chiave è il `db` del core, lo stesso che arriva a
 * `createInstanceResolver` e a `ensureDefaultInstance`.
 */
const pluginDefaultsByDb = new WeakMap<
  object,
  Map<string, DefaultInstanceDefinition>
>();

export function defaultInstanceForApp(
  appId: string,
  db?: object,
): DefaultInstanceDefinition | undefined {
  const declared = db ? pluginDefaultsByDb.get(db)?.get(appId) : undefined;
  return (
    declared ??
    DEFAULT_INSTANCE_DEFINITIONS.find((entry) => entry.appId === appId)
  );
}

/**
 * Registra le istanze di default **dichiarate dai plugin** sul database dato. La chiama
 * `createCore` con le dichiarazioni del registry; i test che montano le rotte a mano
 * possono chiamarla con le stesse dichiarazioni.
 */
export function registerPluginDefaultInstances(
  db: object,
  declarations: readonly PluginDefaultInstanceDeclaration[],
): void {
  const declared = declarations.filter(
    (entry): entry is PluginDefaultInstanceDeclaration & { defaultInstanceName: string } =>
      typeof entry.defaultInstanceName === "string" &&
      entry.defaultInstanceName.trim().length > 0,
  );
  if (declared.length === 0) return;

  const byApp = new Map(pluginDefaultsByDb.get(db) ?? []);
  for (const entry of declared) {
    byApp.set(entry.id, {
      appId: entry.id,
      name: entry.defaultInstanceName.trim(),
      // L'ordine degli agenti è quello di dichiarazione (il record `agents`).
      agents: Object.keys(entry.agents).map((agentId, sort) => ({ agentId, sort })),
    });
  }
  pluginDefaultsByDb.set(db, byApp);
}

/**
 * Id deterministico dell'istanza di default di un utente per un'app.
 * È anche quello che la migration SQL del Core crea (`inst-<appId>-<userId>`):
 * così backfill e creazione pigra parlano dello stesso oggetto e la migration resta
 * idempotente.
 */
export function defaultInstanceId(appId: string, userId: string): string {
  return `inst-${appId}-${userId}`;
}
