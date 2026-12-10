// PROTOTIPO — usa e getta. Dati finti, nessuna chiamata al server.
// Serve solo a far vedere ai prototipi di design una densità realistica.

export interface ProtoBook {
  id: string;
  title: string;
  authors: string;
  year: number | null;
  rating: number | null;
  readAt: string | null;
  status: "read" | "to_read";
  note: string | null;
  coverTone: string; // colore del blocco-copertina (niente immagini remote)
}

export const PROTO_BOOKS: ProtoBook[] = [
  { id: "1", title: "Le città invisibili", authors: "Italo Calvino", year: 1972, rating: 9, readAt: "2026-11-14", status: "read", note: "Ogni città è un modo di guardare la stessa cosa.", coverTone: "#7c3aed" },
  { id: "2", title: "Solaris", authors: "Stanisław Lem", year: 1961, rating: 8, readAt: "2026-10-02", status: "read", note: "Il finale mi ha lasciato addosso un'umidità.", coverTone: "#0ea5e9" },
  { id: "3", title: "La coscienza di Zeno", authors: "Italo Svevo", year: 1923, rating: 7, readAt: "2026-08-19", status: "read", note: null, coverTone: "#f59e0b" },
  { id: "4", title: "Il nome della rosa", authors: "Umberto Eco", year: 1980, rating: null, readAt: "2026-07-01", status: "read", note: "Letto a metà, poi abbandonato.", coverTone: "#dc2626" },
  { id: "5", title: "Dune", authors: "Frank Herbert", year: 1965, rating: 10, readAt: "2026-06-11", status: "read", note: null, coverTone: "#d97706" },
  { id: "6", title: "Sapiens. Da animali a dèi", authors: "Yuval Noah Harari", year: 2011, rating: 6, readAt: "2026-05-04", status: "read", note: null, coverTone: "#65a30d" },
  { id: "7", title: "Norwegian Wood. Tokyo Blues", authors: "Haruki Murakami", year: 1987, rating: null, readAt: null, status: "to_read", note: "Consigliato dal Libraio.", coverTone: "#16a34a" },
  { id: "8", title: "Storia di chi fugge e di chi resta", authors: "Elena Ferrante", year: 2013, rating: null, readAt: null, status: "to_read", note: null, coverTone: "#be123c" },
  { id: "9", title: "L'uomo senza qualità", authors: "Robert Musil", year: 1930, rating: null, readAt: null, status: "to_read", note: null, coverTone: "#475569" },
  { id: "10", title: "Il maestro e Margherita", authors: "Michail Bulgakov", year: 1967, rating: 9, readAt: "2026-03-22", status: "read", note: null, coverTone: "#9333ea" },
];

export const PROTO_USER_MESSAGE =
  "Ho letto Solaris, voto 8. Mi è piaciuto molto il finale, anche se la parte centrale mi ha un po' perso.";

// Markdown realistico: elenco, corsivo, tabella, formula, codice inline.
export const PROTO_ASSISTANT_MESSAGE = `Registrato **Solaris** di Stanisław Lem, voto **8/10**.

Vedo che i tuoi ultimi voti alti sono su *fantascienza filosofica*:

- **Le città invisibili** — 9/10
- **Il maestro e Margherita** — 9/10
- **Dune** — 10/10

Tre titoli che proverei, tenendo conto della tua media di **8,2**:

| Titolo | Autore | Anno | Perché |
|---|---|---|---|
| *La mano sinistra del buio* | U. K. Le Guin | 1969 | La stessa domanda di Solaris, ma dal lato umano |
| *Fiasco* | Stanisław Lem | 1986 | Lem che riscrive Solaris da vecchio, più amaro |
| *Annientamento* | Jeff VanderMeer | 2014 | L'incomprensibile che non si lascia spiegare |

La tua crescita di voto nel tempo segue più o meno questa pendenza (regressione sui voti recenti):

$$ r(t) = 7{,}4 + 0{,}18\\,t $$

dove \`t\` è il mese. Se vuoi, propongo le schede per aggiungerli a *Da leggere*.`;

export const PROTO_CARD = {
  title: "Solaris",
  authors: "Stanisław Lem",
  year: 1961,
  coverTone: "#0ea5e9",
  status: "read" as const,
  rating: 8,
  readAt: "2026-11-30",
  note: "Il finale mi ha lasciato addosso un'umidità.",
};

export const PROTO_APPS = [
  { id: "books", name: "Libri", tagline: "Cronologia letture e consigli", count: "42 letti · 18 da leggere" },
  { id: "fitness", name: "Fitness", tagline: "Allenamenti, carichi e nutrizione", count: "Ultimo WO: 2 giorni fa" },
];
