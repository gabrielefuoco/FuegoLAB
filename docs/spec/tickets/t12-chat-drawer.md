# Ticket T12 · Chat e drawer: agente nudo, membri in bolla, cronologia ripulita

**Fase**: 3 · **Stato**: fatto — `4d57bd6` · **Chi**: ui (gemini-helium medium)
**Dipende da**: T07 (`UnderlineTabs`, `ActionCard`) · **Decisioni**: D5, D7, D13

## Obiettivo

Due schermate della cornice (D5, D13):
- **Chat**: messaggio dell'agente **nudo sul canvas** con riga d'intestazione (icona + nome + ora);
  messaggi degli **altri membri** in bolla a sinistra (`--bg-elevated`, `rounded-card`); **la mia
  bolla** neutra (`--bg-elevated`, `r-sm`/`rounded-control`) a destra; «Copia» in riga discreta nel
  footer del messaggio; Action Card solo per oggetti/azioni (HITL fuori dal testo come già oggi).
- **Drawer/cronologia**: `AppSidebar` con ricerca come campo a sé sopra `UnderlineTabs Recenti |
  Archivio`, via il terzo segmento «Cerca» e via l'icona fumetto ripetuta per riga. Il `RailStrip`
  resta com'è (istanze + agenti + casa + impostazioni).

## Perimetro file

`web/src/core/chat/ChatWorkspace.tsx` (resa dei messaggi, classi delle bolle, footer Copia, skeleton
e azioni seguono lo stesso stile), `web/src/core/chat/ChatAvatar.tsx` se serve,
`web/src/core/chat/chat-motion.css` se serve, `web/src/core/layout/AppSidebar.tsx`, relativi
`__tests__`, `web/src/core/i18n/strings.it.ts`.

## Passi

1. **Chat**:
   - agente (assistente/agente dell'istanza): nessuna superficie né ombra; intestazione
     `[icona agente 16] Nome · HH:MM` (nome `text-meta font-medium`, ora `text-data`), corpo
     `text-body` (o `text-reading` per prosa lunga? no: `text-body`, 14/1.6), markdown renderizzato
     come oggi (prosa a 68ch dentro la colonna 52rem — invariata).
   - altri membri: bolla a sinistra `bg-elevated rounded-card`, intestazione con avatar + nome (già
     `ChatAvatar`).
   - mia bolla: `bg-elevated` (non più `bg-accent-soft`), `rounded-control` (o `rounded-card`),
     allineata a destra come oggi; via `rounded-br-control`.
   - «Copia»: `micro-action` in riga (`text-micro text-muted`, icona 13, hover `--bg-elevated`) in
     footer al messaggio, sempre raggiungibile su touch (non solo hover), con `aria-label`.
   - HITL/Action card: dentro l'elenco ma fuori dal corpo del testo, con `rounded-control` e bordo
     `accent-border`; nessuna ombra extra (usa `shadow-card`).
   - skeleton di caricamento: stesse forme nuove (niente card per l'assistente).
2. **Cronologia (`AppSidebar`)**:
   - `SearchField` dedicato in testa (sopra i tab), `placeholder` esistente; il filtro live è lo
     stesso di oggi.
   - `UnderlineTabs` Recenti | Archivio al posto del `SegmentedControl` a tre voci; lo stato interno
     `drawerTab: "recent" | "archive" | "search"` diventa `"recent" | "archive"`.
   - ogni riga chat: titolo, ora `text-data`, anteprima; **niente icona fumetto**; menu `⋯` e
     azioni invariati.
   - il rail (istanze, agenti) non si tocca; nessun dropdown istanza (D13).
3. Test: `ChatWorkspace` (agente senza superficie; mia bolla `bg-elevated`; membro a sinistra con
   bolla; Copia presente), `AppSidebar` (ricerca fuori dai tab; due soli tab; nessuna icona fumetto).

## Criterio di accettazione

- `bun run typecheck`, `bun test`, `bun run build:web`, `bun run ui:check` (tutte le viste) verdi.
- Nessun `bg-surface`/`shadow-soft` sulle bolle dell'assistente; nessun `bg-accent-soft` sulla bolla
  utente.
- `rg "rounded-pill|rounded-composer" web/src/core/chat web/src/core/layout` → zero.
- Nessuna violazione `famiglia` (i testi del corpo in Inter, le ore in JetBrains Mono).
