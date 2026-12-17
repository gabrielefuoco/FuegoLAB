---
id: 173
title: "Chat dell'istanza: autore e bolle con avatar, `/human` e `@menzioni`"
label: wayfinder:task
status: open
assignee: slave-173
blocked_by: [170, 172]
milestone: M6
created: 2026-12-16
closed: null
---

## Question

Le chat sono dell'istanza e le vedono tutti i membri (grilling, 2026-12-16). Oggi
`chat_messages` non ha un autore (`role: user | assistant` soltanto). Serve:

- **Autore**: colonna `authorId` (nullable: l'assistente non ce l'ha) su `chat_messages`;
  ogni bolla utente porta il nome e l'avatar di chi l'ha scritta.
  UI: le proprie bolle a destra, quelle degli altri a sinistra (come l'agente) ma con nome sopra
  e avatar; l'agente ha icona e avatar (stile Telegram). Le chat di un'istanza sono visibili a
  tutti i membri; la sessione Pi resta per chat (una sola memoria per thread).
- **Chat dell'istanza**: qualunque membro può **rinominare o archiviare** una chat (come può
  scriverci); i messaggi di un membro tolto **restano** nell'istanza, col nome di chi li ha
  scritti.
- **`/human`**: un messaggio che comincia con `/human` viene salvato ma **non sveglia l'agente**
  (nessun turno). Quando l'agente riceve un messaggio nuovo, quel testo è comunque nello storico
  che vede.
- **`@username`**: una menzione manda una **notifica** all'utente taggato (inbox,
  `server/src/core/inbox/`) e il messaggio **sì** sveglia l'agente. Definire come si deriva lo
  username (il nome? la parte locale dell'email? uno slug stabile) e come si rende la menzione nel
  testo.

## Material

- `server/src/core/db/schema.ts` — `chatMessages`, `chatSessions`
- `server/src/core/chat/routes.ts` — invio messaggio, creazione del turno (`/human` = niente turno)
- `server/src/core/inbox/` — notifiche
- `web/src/core/chat/` — bolle, composer
- `web/src/core/layout/shell.ts` — `/a/<agentId>` nell'URL
- `tickets/158-piu-agenti-nella-cornice.md` — il rail degli agenti

## Acceptance / Done when

- Due membri scrivono nella stessa chat: ognuno vede la propria bolla a dx e quella dell'altro a
  sx con nome e avatar; l'agente ha icona e avatar.
- `/human` non crea un turno, ma il testo compare nello storico del turno successivo (test).
- `@username` crea una notifica per l'utente e il messaggio fa partire il turno (test).
- `bun run typecheck && bun test` verdi.

## Risks

- Lo username stabile non esiste oggi: se si usa il nome, due omonimi collidono; decidere uno slug
  una volta e usarlo ovunque.
- `/human` non deve rompere il conteggio `seq` né la coda: è un messaggio normale, solo senza turno.
