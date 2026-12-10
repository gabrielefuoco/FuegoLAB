---
id: 114
title: "Allegare file ai messaggi e scaricarli dal server"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: D2
created: 2026-12-10
closed: 2026-12-10
---

## Question

Devo poter allegare un file a un messaggio (immagine, PDF, CSV, testo) e ritrovarlo
nell'elenco dei messaggi; e devo poter scaricare i file che il server ha in mano.
L'agente deve poter **leggere** il file allegato quando gli scrivo.

## Material

- `server/src/core/chat/routes.ts` — `POST /chats/:chatId/messages`
- `server/src/core/db/schema.ts` — `chat_messages`
- `server/src/core/pi/paths.ts` — `safeResolveUnder`, `sessionsDirFor`
- `server/src/core/pi/sessionHost.ts` — la sessione gira in una sandbox per chat
- `web/src/core/chat/ChatWorkspace.tsx` — composer e rendering messaggi
- `shared/src/apps.ts` — `ChatMessageDto`

## Lavoro

**Server**
1. Tabella `attachments`: `id`, `userId`, `chatId`, `messageId` (null finché non inviato),
   `filename`, `mime`, `size`, `storagePath`, `createdAt`; migrazione Drizzle.
2. `POST /api/chats/:chatId/attachments` — multipart, un file per richiesta. Limiti:
   dimensione massima, allowlist di MIME, nome sanificato, nessun path dall'utente.
   Scrittura in `<DATA_DIR>/uploads/<userId>/<attachmentId>` via `safeResolveUnder`.
3. `POST /chats/:chatId/messages` accetta `attachmentIds: string[]`: valida che siano
   dell'utente e di quella chat, li lega al messaggio, **copia** il file nella sandbox
   della sessione Pi e aggiunge al testo del prompt l'elenco dei file con il loro path,
   così l'agente li apre con i suoi strumenti.
4. `GET /api/attachments/:id` — solo il proprietario; `Content-Disposition: attachment`
   e `Content-Type` corretti; `X-Content-Type-Options: nosniff`.
5. Pulizia: eliminare la chat elimina gli allegati (righe **e** file su disco).

**Web**
6. Composer: pulsante graffetta, selezione multipla e drag&drop; i file scelti compaiono
   come pillole con nome, dimensione e "x" per toglierli; upload immediato con stato.
7. Messaggi: gli allegati appaiono come pillole; click = download dal server.
8. Errori espliciti (troppo grande, tipo non ammesso) con stringhe dal catalogo.

## Acceptance / Done when

- Allego un PNG e un PDF, li vedo nel messaggio, li riscarico **byte identici**
  (confronto `sha256`).
- Con un CSV allegato, l'agente lo legge e ne parla nella risposta.
- Un altro utente non può leggere né scaricare l'allegato (404, non 403).
- File oltre il limite e MIME non ammesso vengono rifiutati prima di scrivere su disco.
- Cancellando la chat non restano file orfani: verifica sul disco, non solo nel DB.

## Risks

- `multipart` con file grandi: va letto in streaming o con un tetto applicato **prima**
  di bufferizzare tutto in memoria.
- Il path del file finisce nel prompt: deve essere un path reale e leggibile dalla
  sandbox, altrimenti l'agente non trova nulla.

## Resolution

Allegati completi, dal caricamento alla sandbox dell'agente.

**Server**
- Tabella `attachments` + migrazione `0004`; il nome del file su disco è l'id, il nome
  originale resta un'etichetta.
- `POST /api/chats/:chatId/attachments` (multipart): controlla `content-length`, poi tipo e
  byte reali; scrive in `<DATA_DIR>/uploads/<userId>/<id>` via `safeResolveUnder`.
- `GET /api/attachments/:id`: solo il proprietario, `Content-Disposition: attachment`,
  `nosniff`, `no-store`.
- `POST /messages` accetta `attachmentIds`, li lega al messaggio (FK), li **copia** in
  `<sandbox>/allegati/<userId>/` e aggiunge al prompt i path reali.
- Cancellare la chat elimina righe **e** file su disco.

**Il buco trovato provando davvero**: l'agente non aveva alcuno strumento per leggere i
file, quindi il path nel prompt era decorativo. Aggiunto un **tool del core**
`read_attachment`, ereditato da tutti gli agenti (la sessione host lo aggiunge sempre
all'allowlist), con lettura testuale fino a 200k caratteri e metadati per i binari.

**Web**
- Graffetta + drag&drop, pillole con nome/taglia/rimozione, upload immediato con stato;
  il pulsante invio è attivo anche con soli allegati.
- Elenco degli allegati nei messaggi; click = download.
- Lista dei MIME in `shared/src/attachments.ts`, **una sola** per client e server.

**Verificato in produzione**: upload 201, download 200 con `sha256` identico, `.exe` → 415,
21 MB → 413, anonimo → 401, altro utente → 404. Un CSV allegato («Panca,60») e la domanda
«dimmi il peso della panca»: l'agente risponde **«La panca pesa 60»**. 11 test server + 2 client.

## Note dopo la verifica a schermo

Due difetti emersi guardando l'app, non dai test:

- **Il composer si alzava lasciando un vuoto in fondo.** Causa: l'auto-scroll usava
  `scrollIntoView`, che risale fino ai contenitori con `overflow-hidden` (shell,
  workspace) e li scrolla; il composer finiva 22 px sopra il bordo e il primo messaggio
  restava tagliato. Ora lo scroll agisce solo sul contenitore dei messaggi
  (`scrollTo`), il `focus` della textarea usa `preventScroll`, e l'altezza delle pagine
  è ancorata al documento (`h-full` + `min-h-[100svh]`) invece che a `100dvh`, che su
  alcuni setup di zoom/scaling risulta più basso del viewport.
- **La copia era appesa sotto la scheda della risposta.** Ora è uno slot *dentro* la
  scheda, in basso a destra, sovrapposta (non riserva spazio), visibile col puntatore e
  sempre visibile dove l'hover non esiste (`@media (hover: none)`).
