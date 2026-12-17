---
id: 159
title: "Il debito rimasto: sei cose dichiarate e mai chiuse"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M4
created: 2026-12-13
closed: 2026-12-16
---

## Question

Chiusa la mappa 3 (151–158), restano **cinque** cose che i ticket hanno **dichiarato** invece di fare, più
tre che stanno in *Not yet specified*. Sono qui, in un ticket solo, perché nessuna vale una giornata:
valgono un'ora ciascuna **quando la loro condizione si presenta**. Ognuna ha scritto sotto *quando*
morde: chi apre questo ticket parte da quella che è già scattata.

Nessuna è un bug: sono scelte con un motivo, fatte in un momento in cui il contesto diceva «non
adesso».

## Chiuso dopo l'apertura

- **HITL in un run di routine** (era la voce 1): chiuso in `743d448` con la politica `hitlPolicy`
  (`keep` per la porta locale, `require-answer` per i run di routine), dedotta **dal dato**
  (`routine_runs.queue_item_id`) invece che passata da quattro punti di chiamata.

## Aperto dal deploy del 2026-12-13

- **I 6 test POSIX non passano nell'immagine runtime.** Sul `mate` (Linux, finalmente) i due test sul
  gruppo di processi **vanno in timeout a 20 s** dentro `fuegolab-fuegolab:latest`, mentre i test
  iniettati (parser, sequenza dei segnali, degradazione Windows) passano.

## Chiuso il 14/12/2026 (ondata 5 + «tutto il resto»)

- **I test POSIX nel container — causa trovata.** `waitForExit` guardava solo `exitCode`: un
  figlio ucciso **da segnale** (SIGTERM/SIGKILL) ha `exitCode === null` e `signalCode` valorizzato →
  la promessa non si risolveva mai. Fix in `shared/src/process.ts` + due test. Non era del test: era
  del prodotto.
- **Voce 2 — nota di ripresa.** `needsResumeNote` in `chat/turns.ts` guarda l'ultimo turno chiuso:
  se è `PROCESS_RESTART`, il turno headless comincia con `RESUME_AFTER_RESTART_NOTE`. 5 test in
  `chat/__tests__/resumeNote.test.ts`.
- **Voce 3 — File del dietista.** `toolbox: { workspace: true, sandbox: false, skills: "readonly" }`
  nel plugin + `workspace: true` nel manifest. Test in `fitness/server/__tests__/dietitianWorkspace.test.ts`.

## Chiuso il 16/12/2026

- **Voce 4 — l'elenco chat è in React Query**, con le mutazioni (commit `139df57`): chiave
  `chatKeys.chats` (la stessa che la palette già leggeva), `chatListApi` per le rotte, rinomina /
  archivia / elimina **ottimistiche** con rollback e invalidazione, `createChat` e gli aggiornamenti
  dell'SSE (`pendingCount`, titolo) via `setQueryData`. Test in
  `chat/__tests__/chatListMutations.test.tsx` (rinomina, archivia, elimina, rollback su rifiuto).
- **Voce 5 — un refetch non rifà più tutte le pagine** (commit `139df57`): la **pagina più recente** è
  una `useQuery` (`chatKeys.messagesLatest`, l'unica pollata / riletta al focus / invalidata); le
  **pagine vecchie** stanno in una `useInfiniteQuery` in una famiglia a parte (`chatHistoryKeys`,
  `refetchOnWindowFocus: false`, `staleTime: Infinity`), chiesta solo da «Carica precedenti».
  **Misura** in `chat/__tests__/messagesHistorySplit.test.tsx`: con 5 pagine caricate, un refetch
  costa 1 richiesta di messaggi (prima 5).

## Spostato altrove

- **Voce 1 — processi *dentro* il container con `SANDBOX_MODE=agent`**: la sua condizione non è
  scattata (default `single`). Vive in [215](215-processi-container-per-agente.md), con la ragione.
- **Le tre in *Not yet specified*** (thread per agente e branch, `history_search`/`history_read`,
  standard Agent Skills): non sono debiti, sono decisioni non prese — restano nella nebbia della
  [mappa 3](../map-3-openbot.md#not-yet-specified), dove stavano.

## Resolution

Il debito della mappa 3 è chiuso il 2026-12-16: voci 2 e 3 il 14/12, voci 4 e 5 con `139df57`
(test inclusi), voce 1 spostata in 215, le tre decisioni non prese restano in *Not yet specified*
della mappa 3. Nessuna voce resta qui senza una delle due strade.
