---
id: 198
title: "L'agente `musica`: cerca, legge libreria e history, propone raccolte e like"
label: wayfinder:task
status: open
assignee: slave-198
blocked_by: [197]
milestone: M12
created: 2026-12-16
closed: null
---

## Question

La definizione d'agente `musica` (nome «Musica») del plugin Media (grilling del 2026-12-16): legge
dal catalogo e da YouTube Music, e **propone** — non scrive mai direttamente. I suoi tool sono suoi
(il `video` ha i suoi); i dati sono dell'istanza.

- **Tool di lettura** (eseguono): `media_search` (catalogo YTM via `ytm search --json`, salva gli
  item nel catalogo), `media_get_library`, `media_get_history`, `media_list_collections`,
  `media_get_collection`.
- **Tool di proposta** (HITL, handler `media.*`): `media_propose_collection` (creare / aggiungere /
  togliere / modificare / cancellare una raccolta — **anche una playlist già esistente su YouTube
  Music**, raccolta collegata con `remotePlaylistId`) e `media_propose_like` (like / unlike). La
  proposta mostra cosa cambia (titoli, non id); alla conferma l'handler chiama `ytm` (197) e
  aggiorna il catalogo/la raccolta locale; all'annulla niente. Dopo il commit, la ricevuta di cosa è
  stato fatto (i distruttivi non chiedono due volte: sono già stati confermati).
- **Prompt**: chi è il `musica`, che tutto è una proposta, che la sessione morta si segnala e ci si
  ferma (regola della skill), che non stampa/dice dati d'account, che le raccolte si propongono con
  un nome e una descrizione. Le regole della skill (`youtube-music/SKILL.md`) si distillano qui.
- Nessuna ricerca parallela/nessun loop che insista su 429: la coda è del wrapper (197).

## Material

- `C:/Users/gabri/.agents/skills/youtube-music/SKILL.md` — le regole («Le regole che un agente deve
  rispettare»), i comandi, i codici 0/1/2/3
- `plugins/books/server/tools.ts`, `hitlHandlers.ts` — il modello `propose_*` + handler
- `plugins/fitness/server/index.ts` — definizione d'agente (`toolNames`, `thinkingLevel`, prompt)
- `tickets/196`, `tickets/197`, `tickets/174`

## Acceptance / Done when

- `media_search` salva gli item nel catalogo e li ritorna; `media_get_library`/`history` leggono;
  `media_list_collections`/`get_collection` leggono le raccolte locali.
- Una proposta di raccolta crea la card HITL; alla conferma la raccolta (locale e remota via finto
  `ytm`) esiste; un like proposto si applica alla conferma.
- Test dei tool con finto `ytm` (niente rete); `bun run typecheck && bun test` verdi.

## Risks

- I payload di una proposta di raccolta con 50 brani: la card HITL va tenuta leggibile (titoli,
  non id) e il payload ha un tetto.
- Il catalogo cresce a ogni ricerca: nessuna potatura in v1 (vedi la nebbia della mappa) — non
  esagerare.
