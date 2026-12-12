import type { PluginGlobalView } from "@core/registry/defineBackendApp";

/**
 * Le viste **generali** del plugin: spec OpenUI Lang che vivono nel pacchetto, uguali per
 * tutti e versionate in git (DESIGN.md → «Ciclo di vita degli artefatti», terzo livello).
 *
 * Stanno in un file a parte per una ragione precisa: così si possono **parsare in un test**
 * senza montare il server né il database (`__tests__/views.test.ts`). Una vista generale
 * rotta è invisibile finché qualcuno non la apre in chat.
 *
 * Nessun dato dell'utente dentro: una spec con numeri veri sarebbe una fotografia di una
 * persona servita a tutti. Per i dati freschi si usa una sorgente `query`, cioè
 * `Query("library", …)`, che il renderer risolve su `/api/books` all'apertura.
 */
export const booksViews: PluginGlobalView[] = [
  {
    id: "libreria",
    title: "La mia libreria",
    library: "chat",
    /**
     * Vista **collegata**: nessun numero scritto qui. `Query("library", {})` chiama
     * `GET /api/books` all'apertura (credenziali incluse), quindi KPI e tabella mostrano
     * sempre la libreria vera di chi guarda. `LibraryView` resta la vista disegnata a mano:
     * questa è la prova che una spec può bastare.
     */
    spec: [
      'root = Card([head, kpi, tbl, follow])',
      'head = CardHeader("La mia libreria", "Letta adesso, non una fotografia")',
      // Terzo argomento: i dati di default, nella forma vera della risposta (un elenco di
      // libri). Mentre carica, la tabella è vuota e i KPI sono 0, invece di far leggere a
      // `lib.title` un `undefined`.
      'lib = Query("library", {}, {title: [], publishedYear: [], rating: [], readAt: []})',
      'read = @Count(@Filter(lib, "status", "==", "read"))',
      'toread = @Count(@Filter(lib, "status", "==", "to_read"))',
      'avg = @Round(@Avg(lib.rating), 1)',
      'kpi = OverviewCardBlock([k1, k2, k3], "grid", true)',
      'k1 = OverviewCardItem("read", k1top, k1metric)',
      'k1top = IconText(k1icon, "neutral", "m", "Letti", "in totale", false, "horizontal")',
      'k1icon = Icon("book-open-check", "text")',
      'k1metric = MetricIndicatorInline("" + read, "libri")',
      'k2 = OverviewCardItem("toread", k2top, k2metric)',
      'k2top = IconText(k2icon, "neutral", "m", "Da leggere", "in attesa", false, "horizontal")',
      'k2icon = Icon("bookmark", "text")',
      'k2metric = MetricIndicatorInline("" + toread, "libri")',
      'k3 = OverviewCardItem("avg", k3top, k3metric)',
      'k3top = IconText(k3icon, "neutral", "m", "Voto medio", "sui libri letti", false, "horizontal")',
      'k3icon = Icon("star", "text")',
      'k3metric = MetricIndicatorInline("" + avg, "su 10")',
      'tbl = Table([Col("Titolo", lib.title), Col("Anno", lib.publishedYear), Col("Voto", lib.rating), Col("Letto il", lib.readAt)])',
      'follow = FollowUpBlock([f1, f2])',
      'f1 = FollowUpItem("Consigliami un libro")',
      'f2 = FollowUpItem("Come sto leggendo quest anno?")',
    ].join("\n"),
  },
  {
    id: "guida",
    title: "Cosa puoi chiedermi",
    library: "chat",
    spec: [
      'root = Card([head, intro, list, follow])',
      'head = CardHeader("La tua libreria", "Cosa posso mostrarti")',
      'intro = TextContent("Registro i libri che leggi e ti mostro i dati come widget: tabelle, card e grafici dentro la chat. Nessun modulo da compilare.")',
      'list = ListBlock([l1, l2, l3, l4], "number", "default")',
      'l1 = ListItem("La mia libreria", "Quanti libri, letti e da leggere, con i voti")',
      'l2 = ListItem("Un libro in particolare", "Trama, dati e se ce l ho già")',
      'l3 = ListItem("Aggiungi una lettura", "Basta titolo e voto: la registro io")',
      'l4 = ListItem("Come sto leggendo", "Ritmo, generi e andamento dei voti")',
      'follow = FollowUpBlock([f1, f2])',
      'f1 = FollowUpItem("Mostrami la mia libreria")',
      'f2 = FollowUpItem("Quanti libri ho letto quest anno?")',
    ].join("\n"),
  },
];
