import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/**
 * Confine del plugin YACA (`film`): tutte le tabelle future inizieranno con `film_`
 * e tutte le rotte stanno sotto `/api/film`.
 *
 * Superficie generata (ticket 05): preset `full` perché servono schede ricche con poster,
 * tag e bottoni (`@OpenUrl` per il trailer) e caroselli/gallerie di poster per le righe.
 */
export const filmCapabilities: PluginCapabilities = {
  tablePrefix: "film_",
  routePrefix: "/film",
  ui: {
    library: "chat",
    preset: "full",
    queries: [
      {
        name: "scheda",
        route: "/film/scheda",
        description:
          "Scheda di un singolo titolo (film o serie): `Query(\"scheda\", { tmdbId, medium })` " +
          "(medium default `\"movie\"`, oppure `\"series\"`). Restituisce " +
          "`{ tmdbId, medium, titolo, anno, poster, trama, voto, generi, durata, trailer }`: " +
          "`anno`, `poster`, `trama`, `voto` (numero), `durata` (es. \"136m\") e `trailer` " +
          "(`{ ytId, url }`) possono essere `null`; `generi` è un array di stringhe (può essere vuoto). " +
          "Se un campo manca, non inventarlo; se `trailer` è `null`, non mostrare alcun bottone trailer.",
      },
      {
        name: "riga",
        route: "/film/riga",
        description:
          "Poster di una riga dell'istantanea viva: `Query(\"riga\", { rowId })`. Restituisce " +
          "`{ rowId, nome, ordine, medium, origine, titoli }` dove `titoli` è un array di " +
          "`{ tmdbId, titolo, poster, anno }` (`tmdbId`, `titolo`, `poster` e `anno` possono essere `null`).",
      },
    ],
  },
};
