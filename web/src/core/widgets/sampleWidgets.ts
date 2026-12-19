/**
 * Widget di esempio, scritti a mano in OpenUI Lang.
 *
 * Servono a due cose: verificare che il ponte dei token funzioni (colori, raggi,
 * ombre, tipografia) e dare un banco di prova per i prompt veri del ticket 3.
 * Sono per la libreria `openuiChatLibrary`, quindi il root è `Card`.
 */
export interface SampleWidget {
  id: string;
  title: string;
  note: string;
  spec: string;
}

export const SAMPLE_WIDGETS: SampleWidget[] = [
  {
    id: "kpi",
    title: "Metriche + grafico",
    note: "Card, InlineHeader, MetricIndicator, BarChart. Verifica accento, ombre e palette.",
    spec: `root = Card([head, kpis, chartHead, chart, note])
head = CardHeader("Lettura", "Ultimi 3 mesi")
kpis = OverviewCardBlock([k1, k2, k3], "grid", true)
k1 = OverviewCardItem("pages", k1top, k1metric)
k1top = IconText(k1icon, "neutral", "m", "Pagine", "ultimi 3 mesi", false, "horizontal")
k1icon = Icon("book-open", "text")
k1metric = MetricIndicatorInline("4.312", "pagine", { direction: "up", value: 12 })
k2 = OverviewCardItem("books", k2top, k2metric)
k2top = IconText(k2icon, "neutral", "m", "Libri", "finiti", false, "horizontal")
k2icon = Icon("library", "text")
k2metric = MetricIndicatorInline("6", "libri", { direction: "up", value: 2 })
k3 = OverviewCardItem("avg", k3top, k3metric)
k3top = IconText(k3icon, "neutral", "m", "Pagine/libro", "media", false, "horizontal")
k3icon = Icon("trending-up", "charts")
k3metric = MetricIndicatorInline("719", "pagine", { direction: "down", value: 3 })
chartHead = InlineHeader("Ritmo di lettura", "Pagine al mese")
chart = BarChart(labels, [s1], "grouped")
labels = ["Gen", "Feb", "Mar"]
s1 = Series("Pagine", [320, 410, 280])
note = Callout("success", "Buon ritmo", "Sei due libri avanti sul piano dell\`anno.")`,
  },
  {
    id: "table",
    title: "Tabella",
    note: "Table + Col, column-oriented. Verifica bordi, intestazioni e densità.",
    spec: `root = Card([head, tbl, note])
head = CardHeader("In lettura", "2 volumi")
tbl = Table([Col("Libro", titles), Col("Autore", authors), Col("Pagine", pages)])
titles = ["Il nome della rosa", "Le città invisibili"]
authors = ["Umberto Eco", "Italo Calvino"]
pages = [512, 176]
note = Callout("success", "Buon ritmo", "Sei due libri avanti sul piano dell'anno.")`,
  },
  {
    id: "form",
    title: "Form + azione",
    note: "Form, FormControl, Input, Select, Buttons. Verifica i controlli con i tuoi token.",
    spec: `root = Card([head, form])
head = CardHeader("Nuovo libro", "Aggiungi al registro")
form = Form("add-book", btns, [f1, f2, f3])
f1 = FormControl("Titolo", Input("title", "Il nome della rosa", "text", { required: true }))
f2 = FormControl("Stato", Select("status", statusOpts, "Scegli…", { required: true }))
statusOpts = [SelectItem("read", "Letto"), SelectItem("to_read", "Da leggere")]
f3 = FormControl("Voto", Input("rating", "8", "number", { required: false }))
btns = Buttons([Button("Salva", @ToAssistant("Salva questo libro"), "primary")])`,
  },
  {
    id: "cards",
    title: "Card ricche",
    note: "SnippetCardBlock, CompositeCardBlock, ContextCardBlock: le card «da prodotto».",
    spec: `root = Card([head, snippets, midHead, comps, ctxHead, ctxs])
head = CardHeader("La tua settimana", "Riepilogo attività")
snippets = SnippetCardBlock([s1, s2], "grid", true)
s1 = SnippetCardItem("pages", s1lhs, s1rhs)
s1lhs = IconText(s1icon, "neutral", "m", "Pagine lette", "ultimi 7 giorni", false, "horizontal")
s1icon = Icon("book-open", "text")
s1rhs = BoldText("number", "1.204", "+18%", "metric")
s2 = SnippetCardItem("sessions", s2lhs, s2rhs)
s2lhs = IconText(s2icon, "neutral", "m", "Sessioni", "questa settimana", false, "horizontal")
s2icon = Icon("activity", "charts")
s2rhs = BoldText("number", "9", "+2", "metric")
midHead = InlineHeader("In evidenza", "Il libro del mese")
comps = CompositeCardBlock([c1], "grid", true)
c1 = CompositeCardItem("book-1", c1header, [c1body], c1footer)
c1header = IconText(c1icon, "neutral", "m", "Il nome della rosa", "Umberto Eco", true, "horizontal")
c1icon = Icon("book", "text")
c1body = MetricIndicatorInline("512", "pagine")
c1footer = { price: BoldText("text", "8/10"), button: c1btn }
c1btn = Button("Apri", @ToAssistant("Apri Il nome della rosa"), "secondary")
ctxHead = InlineHeader("Contesto", "Da dove viene il dato")
ctxs = ContextCardBlock([x1, x2], "grid", true)
x1 = ContextCardItem("src-1", "Goodreads export", "CSV caricato il 3 marzo", "gray")
x2 = ContextCardItem("src-2", "Note personali", "inbox/note.md", "gray")`,
  },
  {
    id: "lists",
    title: "Liste e sezioni",
    note: "ListBlock, SectionBlock, FollowUpBlock: la struttura della risposta.",
    spec: `root = Card([head, list, secs, follow])
head = CardHeader("Da leggere", "Ordinati per priorità")
list = ListBlock([l1, l2, l3], "number", "default")
l1 = ListItem("Le città invisibili", "Italo Calvino · 176 pagine")
l2 = ListItem("Il sentiero dei nidi di ragno", "Italo Calvino · 208 pagine")
l3 = ListItem("Se una notte d inverno un viaggiatore", "Italo Calvino · 264 pagine")
secs = SectionBlock([sec1], false)
sec1 = SectionItem("why", "Perché questi", [w1])
w1 = TextContent("Sono i tre più corti della lista: finiscono in una settimana.")
follow = FollowUpBlock([f1, f2])
f1 = FollowUpItem("Mostrami tutti i libri")
f2 = FollowUpItem("Segna il primo come letto")`,
  },
  {
    id: "chat",
    title: "Com’è in chat",
    note: "Percorso vero: prosa + blocco openui-lang + prosa. La cornice si ritira sul widget.",
    spec: `Ho guardato i tuoi ultimi tre mesi: **la lettura è in crescita**, soprattutto a febbraio.

\`\`\`openui-lang
root = Card([head, kpis, chart])
head = CardHeader("Lettura", "Ultimi 3 mesi")
kpis = OverviewCardBlock([k1, k2], "grid", true)
k1 = OverviewCardItem("pages", k1top, k1metric)
k1top = IconText(k1icon, "neutral", "m", "Pagine", "ultimi 3 mesi", false, "horizontal")
k1icon = Icon("book-open", "text")
k1metric = MetricIndicatorInline("4.312", "pagine", { direction: "up", value: 12 })
k2 = OverviewCardItem("books", k2top, k2metric)
k2top = IconText(k2icon, "neutral", "m", "Libri", "finiti", false, "horizontal")
k2icon = Icon("library", "text")
k2metric = MetricIndicatorInline("6", "libri", { direction: "up", value: 2 })
chart = BarChart(labels, [s1], "grouped")
labels = ["Gen", "Feb", "Mar"]
s1 = Series("Pagine", [320, 410, 280])
\`\`\`

Febbraio è il mese migliore. Se vuoi ti preparo un piano per i prossimi tre.`,
  },
  {
    id: "places",
    title: "Ricerca locali",
    note: "PlacesCarousel + PlaceCard: foto con fallback, voto, prezzo, chip giorni e barra azione.",
    spec: `root = PlacesCarousel("Colazione francese in centro — Vienna", "Innere Stadt (1010 Wien) · croissant + cappuccino ~5,50–9,50 €", "Giorno 1|Giorno 2|Giorno 3", [PlaceCard("PARÉMI", 4.6, "7,50–9 €", "7:30–18 mar–sab", "Bäckerstraße 10", "Boulangerie dietro Stephansdom", 48.2086, 16.3757), PlaceCard("Bäckerei Arthur Grimm", 4.6, "5,50–7 €", "6:30–17 dom chiuso", "Kurrentgasse 10", "Forno dal 1536 · miglior qualità/prezzo", 48.2108, 16.3694)])`,
  },
];
