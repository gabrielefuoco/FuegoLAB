---
id: 129
title: "Invalidazione delle sessioni in pool quando cambiano skill, prompt o tool"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H2
created: 2026-12-11
closed: 2026-12-11
---

## Question

Il pool di `PiSessionHost` congela prompt di sistema, blocco skill, tool e `thinkingLevel` alla
creazione della sessione (TTL 10 min, max 20). Il pannello Skill scrive `SKILL.md` su disco ma
non invalida nulla: l'utente salva una skill e il modello non la vede finché la sessione non
scade o il processo riavvia. Lo stesso vale per una skill scritta dall'agente (file-editor) e
per un cambio di prompt/tool deployato.

## Material

- Review senior: [Q7 — Invalidazione delle sessioni in pool (P3)](../../../docs/reviews/senior-2026-12-11/Q7-invalidazione-delle-sessioni-in-pool-p3.txt) (`computeSessionConfigHash`, `invalidateAgentSessions`, verifica in
  `acquire()` con stat dell'albero skill)
- `server/src/core/pi/sessionHost.ts` (`acquire`, `createDefaultSession`, `loadAgentSkills`),
  `server/src/core/workspace/skillRoutes.ts` (`PUT /skills/:name`, `DELETE`),
  `server/src/core/workspace/skills.ts` (`skillsDirsFor`)
- `web/src/core/i18n/strings.it.ts` (il testo che oggi promette un comportamento inesistente)

## Acceptance / Done when

- `computeSessionConfigHash(input)`: firma deterministica di `agentId`, `systemPrompt`,
  `modelOverride`, `thinkingLevel`, `toolbox`, provider/modello, `allowedToolNames` e albero
  skill (`path relativo + size + mtimeMs`, `readdir`+`stat`, nessuna lettura di contenuto);
- la chiave del pool include l'hash: al primo `acquire` successivo a un cambiamento la sessione
  viene ricreata;
- `invalidateAgentSessions(userId, agentId)` chiamata da `PUT/DELETE /api/skills/:name` (e dal
  salvataggio dei file in `skills/`), con **flag differito** se la sessione è busy: non si
  distrugge una sessione in mezzo a un turno;
- test: salva una skill → il turno successivo la vede senza riavviare; modifica una skill
  durante un turno → il turno in corso finisce, il successivo la vede; nessun `dispose` su
  sessione busy.

## Risks

- L'hash per `acquire` costa un `readdir`/`stat`: misurare su un workspace con 200 file e
  mettere una cache breve (es. 1 s) se serve.
- `mtimeMs` può non cambiare su filesystem con granularità grossa: includere `size`.
- Non usare l'hash come unica difesa: l'invalidazione esplicita è quella che dà la garanzia.

## Resolution

**Superato dalla decisione del ticket *Capacità e saturazione*: niente pool.**

La sessione Pi viene creata all'inizio del turno e distrutta alla fine. Non esiste una cache di
prompt/skill/tool da invalidare: ogni turno legge lo stato corrente del disco. Il bug "salvo una
skill e il modello non la vede" sparisce per costruzione, non per un meccanismo di invalidazione.

Se in futuro si reintroduce un pool, questa decisione va riaperta insieme a un budget di memoria:
il calcolo dell'hash di configurazione resta la strada corretta (vedi Q7 del review).
