/**
 * Istanze di default dichiarate dalle app (ticket 170).
 *
 * Qui c'è la copia lato **server** di ciò che i manifest web dichiarano in
 * `PluginMeta.defaultInstanceName`: il server non importa React/manifest web nella
 * migration, ma ha bisogno degli stessi nomi e degli stessi agenti per creare
 * l'istanza di default di ogni utente esistente. Libri → «La mia libreria» (un solo
 * agente, il Bibliotecario), Fitness → «Palestra» (Coach e Nutrizionista), Briefing →
 * «Il mio briefing» (Curatore), Media → «I miei media» (Curatore e Video; `musica` arriva con 198). Le app che non compaiono qui non hanno istanza di
 * default: il rail parte vuoto (Viaggi, Studio).
 */
export interface DefaultInstanceDefinition {
  readonly appId: string;
  readonly name: string;
  readonly agents: readonly { readonly agentId: string; readonly sort: number }[];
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
  },
  {
    appId: "media",
    name: "I miei media",
    agents: [
      { agentId: "curator", sort: 0 },
      { agentId: "video", sort: 1 },
    ],
  },
];

export function defaultInstanceForApp(
  appId: string,
): DefaultInstanceDefinition | undefined {
  return DEFAULT_INSTANCE_DEFINITIONS.find((entry) => entry.appId === appId);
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
