# Eleggere un widget a pagina: proposta + conferma

## Obiettivo (una frase)

L'agente può **proporre** che un widget diventi una pagina (un artefatto `user`), ma non può
crearlo: la pagina esiste solo quando l'utente conferma. Serve un percorso HITL, non una
scrittura silenziosa.

## Contesto che ti serve (non è nel codice)

FuegoLAB: Core (Hono+Bun+SQLite) + plugin. I widget sono programmi **OpenUI Lang** che l'agente
scrive in un blocco ```openui-lang. Gli artefatti hanno tre livelli (`DESIGN.md`, radice):

| livello | chi lo crea | come |
|---|---|---|
| turno | l'agente | il blocco nel messaggio |
| `user` (pagina fissata) | **l'utente** | bottone «Fissa» → `POST /api/apps/:appId/artifacts` |
| `global` (vista) | il **plugin** | `views` in codice |

Oggi l'agente ha solo il primo livello. Il resto di questo brief è il secondo.

**Il giro HITL esiste già e va riusato, non reinventato.** Leggilo in quest'ordine:
1. `shared/src/hitl.ts` — `PendingAction`, stati, contratti di conferma.
2. `plugins/books/server/tools.ts` (funzione `propose_book_actions`, ~riga 163) — un tool che
   crea `pending_actions` invece di scrivere.
3. `server/src/core/hitl/service.ts` (~riga 68) — `resolveHandler`: il confirm esegue
   `getApp(appId).hitlHandlers[actionType]`.
4. `web/src/core/hitl/types.ts` — `HitlRendererEntry`: `getHeader`, `CardBody`, `ReceiptRow`.
5. `web/src/core/hitl/HitlCarousel.tsx` — dove le schede vengono disegnate.
6. `web/src/core/artifacts/api.ts` — `pinArtifact()`; `POST /api/apps/:appId/artifacts`.

## Cosa fare

1. **Tipi** in `shared/src/artifacts.ts`: il tipo del payload della proposta
   (`{ title: string; spec: string }`) e la costante con il nome del tipo azione
   (`"pin_page"`). Un solo posto, con un commento che spiega perché è HITL.
2. **Tool `propose_page`**, disponibile per le app che dichiarano `ui` (capability), senza che il
   plugin debba dichiarare niente. Input: `title`, `spec`.
   - **Rifiuta** uno spec che non contiene `Query(`: una pagina con numeri congelati diventa
     bugiarda al primo dato nuovo, e questa è la regola che ci siamo dati (`DESIGN.md`, e la
     skill lo dice già: «never propose a page whose spec has frozen numbers»). Messaggio
     d'errore che spiega come rimediare, non solo «rifiutato».
   - Rifiuta titolo vuoto e spec vuoto.
   - Crea **una** `pending_action` di tipo `pin_page`; non scrive artefatti.
3. **Handler di conferma** per `pin_page`: alla conferma inserisce la riga in `artifacts`
   (riusa la funzione che già usa la rotta `POST /api/apps/:appId/artifacts`, non duplicarla) e
   restituisce l'artefatto creato. Idempotente: due conferme = un artefatto.
4. **Renderer web** per `pin_page`: `getHeader` (etichetta + tono), `CardBody` che **disegna il
   widget** con `WidgetRenderer`/`OpenUIRenderer` e il `toolProvider` (i dati devono essere
   veri anche nell'anteprima), `ReceiptRow` che dopo la conferma mostra la pagina fissata.
5. **Wiring**: il tool e il renderer devono comparire per ogni app con `ui`, senza modificare i
   plugin. Il gate `bun run gate:fourth-app` deve restare verde.
6. **Prompt**: una riga nel prompt degli agenti con `ui` (accanto al `WIDGET_PREAMBLE`, o nel
   testo del tool: preferisci la descrizione del tool) — «se un widget merita di vivere fuori
   dalla chat, proponilo con `propose_page`; deve leggere da `Query`».
7. **Test** (obbligatori):
   - il tool rifiuta spec senza `Query(` (e dice perché);
   - il tool non scrive in `artifacts`, crea una `pending_action`;
   - la conferma crea l'artefatto, e due conferme non ne creano due;
   - lo spec proposto **parsa** contro `shared/src/openui/chat.json-schema.json`.

## Comandi di verifica (devono passare tutti)

```bash
bun run typecheck
bun test
bun run gate:fourth-app
bun run openui:gen     # se tocchi la skill o il generatore
```

## Vincoli

- Non toccare `plugins/books/**` (l'unica eccezione: se serve un test end-to-end, aggiungilo in
  `server/src/core/**` o in `scripts/__tests__/**`).
- Non cambiare `POST /api/apps/:appId/artifacts` (il gesto «Fissa» resta com'è).
- Non aggiungere dipendenze. Niente `Mutation` lato widget.
- Se una parte si rivela impraticabile, **fermati e chiedi** (`slaves ask`) invece di aggirare il
  vincolo: le decisioni di design le prendo io.

## Cosa restituire nel report

1. File toccati, una riga di motivo ciascuno.
2. Il percorso completo: prompt del modello → tool → `pending_action` → conferma → riga in
   `artifacts` → cosa vede l'utente. Con i nomi veri dei file.
3. Come hai fatto a far comparire tool e renderer senza toccare i plugin (e perché è il punto
   giusto).
4. Esito dei quattro comandi (ultime righe).
5. Cosa NON hai fatto e perché.
6. Come si verifica a mano: la frase da scrivere in chat, e cosa deve comparire.
