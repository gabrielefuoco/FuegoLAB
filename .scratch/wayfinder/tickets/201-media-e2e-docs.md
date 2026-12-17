---
id: 201
title: "Media end-to-end: ricerca → proposta → conferma → raccolta, video → trascrizione → proposta al musica; e i docs"
label: wayfinder:task
status: open
assignee: slave-201
blocked_by: [198, 199, 200]
milestone: M12
created: 2026-12-16
closed: null
---

## Question

La prova che il giro intero di Media regge, con i CLI **finti** (`ytm` e `yt-dlp`: niente rete,
niente chiavi LLM, sul modello di `scripts/e2e.sh`), più la documentazione.

Scenario:
1. **Musica**: il `musica` cerca («jazz per lavorare»), gli item entrano nel catalogo; propone una
   raccolta con N brani; la card HITL mostra i titoli; alla conferma la raccolta esiste (locale +
   chiamata di scrittura al finto `ytm`); all'annulla niente.
2. **Like**: `media_propose_like` proposto e confermato → il finto `ytm` riceve il like.
3. **Video**: il `video` aggiunge un canale (handle → channelId), elenca i video, trascrive un video
   (sottotitoli finti) e lo riassume in chat; se vuole salva il `.md` come artefatto.
4. **Passaggio**: la trascrizione nomina un artista → il `video` scrive una proposta con
   `origin: video` → il `musica` la riprende in una sua proposta di raccolta.
5. **Sessione morta**: il finto `ytm` esce con codice 1 → il tool risponde «sessione morta», non
   tenta altro, il pannello/impostazioni lo mostra.
6. **Pannelli**: cambiando agente nel rail, il pannello passa da Musica (raccolte + proposte) a
   Video (canali + video).
7. **Serializzazione**: due chiamate a `ytm` in un turno non partono in parallelo.
8. **Istanza condivisa**: un secondo membro vede le stesse raccolte e i canali (i dati sono
   dell'istanza).

Più: aggiornare `docs/spec/08-plugins.md` (pannello per agente, il plugin Media, il wrapper del
CLI) e il `README.md` (app Media, installazione di python/uv/ytm/yt-dlp, la sessione).

## Material

- `scripts/e2e.sh`, `server/scripts/e2e-fake-server.ts`; un finto `ytm` e un finto `yt-dlp`
- `tickets/195`–`200`; `docs/spec/08-plugins.md`, `README.md`

## Acceptance / Done when

- Lo scenario 1–8 passa in un test/script automatico.
- La documentazione descrive il pannello per agente, il plugin Media, come si installa e si carica
  la sessione; `bun run typecheck && bun test` verdi.

## Risks

- 201 arriva dopo sei ticket: se qualcosa è cambiato in corsa si aggiorna lo scenario, non lo si
  forza.
