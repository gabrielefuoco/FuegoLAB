Sei un ingegnere full-stack. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

Il committente ha notato tre difetti nel modo in cui l'agente **si vede mentre lavora**. Testo suo:
> «katex non renderizza il messaggio mentre l'agente scrive (ma solo alla fine, quindi l'effetto è
> bruttino) · quando l'agente pensa non appare nulla · le chiamate agli strumenti appaiono sopra e non
> sotto (o meglio: facciamole apparire come se fossero messaggi multipli da parte dell'agente, idem per
> quello che scrive dopo, così c'è più ordine)»

## Obiettivo

Il turno dell'agente deve leggersi come una **sequenza ordinata di parti**, ognuna nel punto in cui
avviene: *pensiero*, *chiamata strumento*, *testo*. Oggi il testo si accumula in un buffer unico, i tool
finiscono in una lista a parte mostrata **sopra** il testo, e il markdown/KaTeX appare solo a turno finito.

## Perimetro

Tuo: `shared/src/sse.ts`, `server/src/core/chat/routes.ts`, `web/src/core/chat/useChatStream.ts`,
`web/src/core/chat/ChatWorkspace.tsx`, `web/src/core/chat/chatState.ts` (se esiste), e i test relativi.
**Non** toccare `tokens.css`, `AppHeader.tsx`, `WorkspaceShell.tsx`, `BooksApp.tsx`: un altro worker sta
lavorando sulla coerenza visiva in parallelo. In `ChatWorkspace` puoi usare la classe `scroll-slim`
(l'utility la definisce l'altro worker; se non esiste ancora, applicala comunque).

## Cosa fare

1. **Eventi nuovi per i pensieri.** L'SDK emette, dentro `message_update`, `assistantMessageEvent.type`
   `thinking_start` / `thinking_delta` / `thinking_end` (verificato nei `.d.ts` installati). Aggiungi a
   `shared/src/sse.ts` gli eventi corrispondenti (`thinking_start`, `thinking_delta`, `thinking_end`),
   **in modo additivo**: il client deve continuare a funzionare se non arrivano.
2. **Server** (`core/chat/routes.ts`): mappa quei eventi su SSE esattamente come fai per `text_delta`, e
   **persisti le parti**. Oggi `chat_messages.toolSummaryJson` contiene un array piatto di tool: estendilo
   a `{ parts: [...] }` mantenendo la lettura compatibile con il formato vecchio (array piatto) per i
   messaggi già in DB. Niente nuove colonne, niente migration.
3. **Client** (`useChatStream`): smetti di accumulare `streamingText` + `activeTools` separati. Mantieni
   un **array ordinato di parti**:
   ```ts
   type StreamPart =
     | { kind: "thinking"; text: string }
     | { kind: "tool"; id: string; name: string; label: string; status: "running" | "done" | "error" }
     | { kind: "text"; text: string; done: boolean };
   ```
   Una nuova parte `text` si apre quando arriva il primo `text_delta` dopo un tool o dopo un pensiero; i
   delta successivi si aggiungono a quella. Stessa logica per `thinking`.
4. **Rendering** (`ChatWorkspace`): renderizza le parti **in ordine** dentro la card dell'assistente:
   - **pensiero**: blocco discreto (testo piccolo, corsivo, tinta più bassa), con un'etichetta
     («Pensa…» / «Ha pensato»), collassabile quando finito. Deve essere **visibile durante**, non sparire.
   - **tool**: riga compatta come «passo» dell'agente (icona, etichetta leggibile, stato spinner/ok/errore),
     **nel punto in cui avviene**, non in cima.
   - **testo**: markdown renderizzato **durante lo streaming** (questo è il punto: niente più testo piatto
     fino alla fine).
5. **Markdown live senza sfarfallii**: il markdown incompleto si deve poter renderizzare. Instrada `rehype-katex`
   con `throwOnError: false`, e proteggi i blocchi `$$…$$` incompleti (se una formula è aperta e non chiusa,
   mostra il testo grezzo di quel blocco invece di un errore). Non introdurre librerie nuove.
6. **Stato attesa**: se il provider tarda (nessun evento per >1,5 s) mostra un indicatore «sta pensando»
   subito, così non c'è il vuoto.
7. **Test**: aggiorna/aggiungi test sul parser SSE e sull'accumulo delle parti (ordine pensiero→tool→testo,
   due segmenti di testo interrotti da un tool, `thinking` senza `text`, formato vecchio di
   `toolSummaryJson`). `bun test` deve restare verde (146 oggi, più i tuoi).

## Vincoli

- Non cambiare il contratto degli eventi **esistenti**: solo aggiunte.
- Non toccare la persistenza in modo distruttivo: i messaggi vecchi devono continuare a leggersi.
- `bun run typecheck` exit 0 · `bun test` verde · `bun --cwd web run build` ok.

## Come verificare senza spendere molti token

Serve un turno vero per vedere pensiero+tool+testo interleaved. Usa una copia di `~/.pi/agent` come
`AGENT_DIR` (provider `opencode-go`, mai l'originale) e fai **due** prompt brevi al Libraio, del tipo
«registra Solaris voto 9» (provoca un tool) e «consigliami qualcosa di breve» (provoca testo).
Cattura: la sequenza delle parti con Playwright (screenshot a metà streaming e a fine), più il log degli
eventi SSE grezzi (`curl -N`).

## Consegna

`docs/research/stream-review.md` (max 50 righe): il tipo `StreamPart`, gli eventi aggiunti, come si legge
il formato vecchio, la trascrizione di un turno reale (ordine delle parti), e le scelte fatte per il
markdown incompleto.
Screenshot in `docs/research/stream-<momento>.png` (metà turno, fine turno), in chiaro e in scuro.
Ultima riga: `REPORT: stream — <una riga>`, poi stampa solo quella.

## PORTS (lavori in parallelo sullo stesso repo)

Usa **PORT=3100** per il server (`PORT=3100 bun run server/src/index.ts`) e **5273** per Vite
(`bun --cwd web dev -- --port 5273`). L'altro worker usa 3000/5173: non toccare quelle porte, non fermare i
suoi processi. Ricorda di proxare `/api` sul tuo server: se il proxy di Vite punta a 3000, avvia il tuo
server su 3000 **solo dopo** aver chiesto, oppure usa un `vite.config` temporaneo non committato.
