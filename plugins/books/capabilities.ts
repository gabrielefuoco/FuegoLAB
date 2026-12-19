import type { PluginCapabilities } from "@fuegolab/shared/plugin";

/**
 * Confine del plugin Libri (ticket 133).
 *
 * Il prefisso è quello **storico**: la tabella `books` nasce nella migration 0000 del core
 * e non viene rinominata. Il prefisso dichiara il presente, non impone il passato.
 */
export const booksCapabilities: PluginCapabilities = {
  tablePrefix: "books",
  routePrefix: "/books",
  /**
   * Superficie generata: il bibliotecario può mostrare i dati come widget in chat.
   * La grammatica non sta nel prompt: è una skill seminata nel suo workspace
   * (`skills/openui/`) e lui la legge quando deve disegnare. Vedi DESIGN.md.
   */
  // `minimal`: l agente legge ~17 kB di firme invece di ~36 kB, e non può scegliere
  // componenti che non servono (form, gallerie, modali). Vedi DESIGN.md → preset.
  ui: {
    library: "chat",
    preset: "minimal",
    /**
     * Sorgenti dati dei widget: il widget scrive `Query("library", {})` e il renderer
     * chiama `GET /api/books` all'apertura, con i cookie della persona. Così una vista
     * generale mostra la libreria vera invece di numeri scritti a mano. La rotta è quella
     * del plugin (`/books`, montata sotto `/api`): la compone il core, il modello non la vede.
     */
    queries: [
      {
        name: "library",
        route: "/books",
        // La forma fa parte del contratto: il modello scrive `Query("library")` e poi legge
        // i campi nello spec. Dire solo "elenco dei libri" lo portava a scrivere `lib.books`
        // (la forma del suo tool `get_library`) su un array, e la pagina usciva vuota.
        description:
          "La libreria dell'utente: **array** di libri, non un oggetto. Campi: title, authors, " +
          "status (read/to_read), rating (0-10 con passi di 0,5), publishedYear, readAt, " +
          "categories, flair (etichette libere), pages, publisher, language, longDescription. " +
          "Si usa così: `books = Query(\"library\", {})`. `authors`, `flair` e `categories` " +
          "sono array: non si stampano da soli in una tabella.",
      },
      {
        name: "stats",
        route: "/books/stats",
        // Il conto lo fa il plugin. Chiedere al modello di aggregare con `@Filter`/`@Avg`
        // dentro lo spec significava vedergli sbagliare gli argomenti e mostrare 0 — un numero
        // falso che sembra un dato, il difetto peggiore per questa app.
        description:
          "I conteggi della libreria, **già calcolati**: `stats = Query(\"stats\", {})` restituisce " +
          "`total`, `read`, `toRead`, `avgRating` (numero o null), `ratedCount`. " +
          "Per i KPI usa questi campi, non aggregare a mano con `@Filter`/`@Avg`.",
      },
      {
        name: "rows",
        route: "/books/rows",
        // Righe **già pronte** per una tabella: la colonna autore è una stringa, lo stato è in
        // italiano, anno/voto/data sono testo. Serve perché dentro lo spec l'agente non può
        // unire un array né tradurre un valore: mostrarlo grezzo era l'unica alternativa.
        description:
          "Le stesse righe di `library`, ma pronte da disegnare: **array** di `{title, author, " +
          "year, status, rating, readOn}` dove tutto è già una stringa e lo stato è in italiano " +
          "(«letto»/«da leggere»). Usala per le tabelle: `rows = Query(\"rows\", {})`.",
      },
    ],
  },
};
