# Ticket T16 · Artefatti (core), Fonti (Briefing), Studio

**Fase**: 4 · **Stato**: fatto — `b1053a7` · **Chi**: ui (gemini-helium medium)
**Dipende da**: T07, T08 (`CollectionView`/`FilterSheet`) · **Decisioni**: D5, D14, D17, D18

## Obiettivo

- **Artefatti** (core, vale Briefing + Studio + chiunque): D14.
- **Fonti** (Briefing): D17.
- **Studio**: solo sezioni leggibili + lettore editoriale (D18); nessun cambio strutturale; più lo
  `status` del plugin per la Home (D11).

## Perimetro file

`web/src/core/artifacts/ArtifactsSurface.tsx`, `web/src/core/artifacts/group.ts`,
`plugins/briefing/web/SourcesPanel.tsx`, `plugins/briefing/web/manifest.ts` (`status`),
`plugins/studio/web/manifest.ts` (`status`), test relativi, `web/src/core/markdown/markdown.css`
(solo se le classi del lettore sono lì), `web/src/core/i18n/strings.it.ts`.

## Passi

1. **Lista artefatti** (`ArtifactsSurface`):
   - stato in `UnderlineTabs`: `Tutte` | `Bozze N` | `Pubblicate N`;
   - via le tre file di Chip: tag, altre proprietà del frontmatter e cartella vanno nel sheet `Filtri`
     (`CollectionView`/`FilterSheet`: usa `filters` con gruppi «Tag», «Cartella», e le proprietà
     booleane/`status` se utili). Il conteggio attivo sul bottone;
   - cartelle come intestazioni di sezione con **nome leggibile** (deriva dal path: `storia/reti/…` →
     «Reti», vedi `group.ts`; il path `.md` non si mostra mai);
   - righe piatte con hairline: titolo `text-title`, sotto una riga `text-data` (data + `· durata
     lettura` quando c'è), badge `Bozza` (`text-micro`, `accent-soft`/`accent-ink`, `rounded-badge`)
     solo se bozza; niente card, niente pill `Markdown`/`briefing`, niente `Ordine nel documento`;
   - stati vuoto/ricerca/errore invariati.
2. **Lettore** (`ArtifactsSurface` vista dettaglio): header a **una riga** (`← Tutte` |
   `Modifica in chat` + `⋯`); menu `⋯` → `Aggiorna`, `Scarica`, `Dettagli` (sheet con proprietà
   frontmatter e file — riusa il contenuto dell'attuale pannello proprietà). Via la barra del path
   `.md`, via il box grigio dei metadati in pagina. Titolo `text-subtitle`/`display`, corpo in
   `text-reading`, liste in `text-body`, tabelle dati in mono; executive summary con barra accento
   verticale (se il markdown lo segnala già, adegua lo stile).
3. **Fonti** (`SourcesPanel`): stella nuda (`IconButton bare`, 44 px, tooltip «Importante»/«Normale»,
   `aria-pressed`) al posto della pillola `★ Importante`; via le `Chip` di tipo/categoria: una riga
   `text-data` `RSS · AI · 21 dic, 06:00`; «in pausa» come etichetta di testo `text-micro` in
   `--accent-ink`; restano le sezioni richiudibili `Importanti · N` / `Normali · N` (che dicono il
   tier), occhio e cestino; «Genera adesso» senza stelline (nessuna emoji); testata con
   `UnderlineTabs`? no: la ricerca basta come oggi.
4. **Studio**: verifica che la bottom bar sia a 2 tab (già), che le sezioni usino i nomi leggibili di
   `group.ts` e che il lettore erediti il punto 2.
5. **`status`**: `plugins/briefing/web/manifest.ts` → «Nuovo oggi» / `null` (dalla notifica di
   briefing di oggi o dall'ultimo artefatto briefing di oggi); `plugins/studio/web/manifest.ts` →
   «N materie» (istanze) o `null`.

## Criterio di accettazione

- Test aggiornati: lista (tab di stato, sheet filtri, nessun `.md`, `Bozza` solo se bozza), lettore
  (menu ⋯ → Dettagli; titolo in serif; corpo in `text-reading`), fonti (stella nuda, riga mono,
  sezioni), studio (sezioni leggibili).
- `bun run typecheck`, `bun test`, `bun run build:web`, `bun run ui:check` verdi; nessuna violazione
  `famiglia`.
- `rg "\.md|Markdown" web/src/core/artifacts/ArtifactsSurface.tsx` → nessuna stringa visibile all'utente.
