/**
 * Configurazione del servizio Places (ticket 213), letta da `.env` come fa l'accesso al web
 * (`pi/webAccess.ts`): parsing **puro**, nessun `process.exit()`, e nessun valore segreto
 * dentro i messaggi d'errore — si dice *quale* variabile è sbagliata, mai *cosa* conteneva.
 */

/** Default del freno locale: 100 richieste/giorno, come la quota della Maps Demo Key. */
export const DEFAULT_GEO_DAILY_CAP = 100;

export interface PlacesEnvOptions {
  /**
   * Chiave della Places API (New): la **Maps Demo Key** (`GOOGLE_MAPS_API_KEY`, alias
   * `GOOGLE_MAPS_DEMO_KEY`). Vuota = servizio non configurato: il client risponde con un
   * errore chiaro al primo uso, il Core parte lo stesso.
   */
  apiKey: string;
  /** Tetto giornaliero di richieste di rete (`GEO_DAILY_CAP`, default 100). */
  dailyCap: number;
}

export type PlacesEnvParseResult =
  | { ok: true; value: PlacesEnvOptions }
  | { ok: false; errors: string[] };

export function parsePlacesEnv(
  source: Record<string, string | undefined> = process.env,
): PlacesEnvParseResult {
  const errors: string[] = [];

  const apiKey =
    source.GOOGLE_MAPS_API_KEY?.trim() ||
    source.GOOGLE_MAPS_DEMO_KEY?.trim() ||
    "";

  const rawCap = source.GEO_DAILY_CAP?.trim();
  let dailyCap = DEFAULT_GEO_DAILY_CAP;
  if (rawCap) {
    const parsed = Number(rawCap);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      errors.push(
        `GEO_DAILY_CAP: deve essere un intero positivo (ricevuto "${rawCap}")`,
      );
    } else {
      dailyCap = parsed;
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { apiKey, dailyCap } };
}
