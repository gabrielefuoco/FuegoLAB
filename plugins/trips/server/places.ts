import {
  DEFAULT_GEO_DAILY_CAP,
  createPlacesClientFromEnv,
  parsePlacesEnv,
  type PlacesClient,
} from "@core/places";

/**
 * Il client Places che usano i tool del Pianificatore (ticket 178).
 *
 * Il servizio è **del Core** (`@core/places`, ticket 213): qui non si riscrive nulla, si
 * sceglie solo **quale istanza** passa ai tool. Due vincoli che valgono più del resto:
 *
 * 1. **Un client solo per processo** (quando non ne viene iniettato uno): il freno
 *    giornaliero `GEO_DAILY_CAP` vive dentro il client, in memoria. Crearne uno a ogni
 *    turno azzererebbe il contatore e la quota della Maps Demo Key si consumerebbe senza
 *    accorgersene.
 * 2. **La chiave si legge tardi**: `process.env` viene letto alla prima chiamata, non
 *    all'import. Il plugin è importato dal registro prima che `main()` carichi il `.env`,
 *    e una chiave vuota letta troppo presto resterebbe vuota per sempre.
 */
let sharedClient: PlacesClient | null = null;

/** Azzera il client condiviso: i test che cambiano `process.env` partono da qui. */
export function resetSharedPlacesClient(): void {
  sharedClient = null;
}

/**
 * Il client Places del plugin: quello iniettato (test, core) oppure quello condiviso,
 * costruito da `GOOGLE_MAPS_API_KEY`/`GEO_DAILY_CAP` al primo uso. Senza chiave il client
 * esiste lo stesso e risponde `MISSING_API_KEY` al primo tool: il Core parte comunque.
 */
export function resolvePlacesClient(injected?: PlacesClient): PlacesClient {
  if (injected) return injected;
  if (sharedClient) return sharedClient;
  const parsed = parsePlacesEnv(process.env);
  const env = parsed.ok
    ? parsed.value
    : { apiKey: "", dailyCap: DEFAULT_GEO_DAILY_CAP };
  sharedClient = createPlacesClientFromEnv(env);
  return sharedClient;
}
