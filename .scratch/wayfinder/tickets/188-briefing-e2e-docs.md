---
id: 188
title: "Briefing end-to-end: feed finti → fetch → artefatto del giorno → resa; e la documentazione"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [186, 187]
milestone: M9
created: 2026-12-16
closed: 2026-12-17
---

## Question

La prova che il giro intero regge, senza rete e senza chiavi LLM (come `scripts/e2e.sh` con il
server finto), più la documentazione da aggiornare.

Scenario:
1. Si aggiunge una fonte RSS (fixture locale) e un canale YouTube (fixture) → il job di fetch
   inserisce gli item; un secondo fetch non duplica.
2. La routine (o «fammi il briefing») fa girare il Curatore con l'agente finto che scrive
   `briefings/AAAA-MM-GG.md` e chiama `save_artifact`.
3. L'artefatto compare nella superficie Artefatti, reso: markdown + widget OpenUI + mermaid + HTML
   sanificato + embed YouTube + anteprima di link.
4. La notifica in inbox compare solo se la persona non sta guardando.
5. Giornata senza item nuovi: l'artefatto esiste lo stesso con «niente di rilevante».
6. Seconda generazione nello stesso giorno: aggiorna lo stesso artefatto (nessun duplicato).

Più: aggiornare `docs/spec/08-plugins.md` (artefatti = documenti + `save_artifact`, il renderer
condiviso, la skill nel workspace) e il README (l'app Briefing tra le app).

## Material

- `scripts/e2e.sh`, `server/scripts/e2e-fake-server.ts`
- `plugins/briefing/`, `tickets/181`–`187`
- `docs/spec/08-plugins.md`, `README.md`

## Acceptance / Done when

- Lo scenario 1–6 passa in un test/script automatico.
- La documentazione del plugin descrive artefatti-documento, `save_artifact`, notifica e il
  renderer ricco; `bun run typecheck && bun test` verdi.

## Risks

- 188 arriva dopo sette ticket: se qualcosa è cambiato in corsa, si aggiorna lo scenario, non lo si
  forza.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `5c96242`): e2e offline in `plugins/briefing/server/__tests__/briefingE2E.test.ts` (rotte vere Core + plugin, `FakeAgentSession` che usa i tool veri `briefing_get_items`/`write`/`save_artifact`, `PiSessionHost` vero): discovery e creazione fonte RSS + canale YouTube da fixture con ETag; tick delle 06:00 (`beforeRun` = fetch) inserisce solo gli item in finestra; secondo fetch 304 senza duplicati; il Curatore finto scrive `briefings/2026-12-16.md` e lo registra; l'artefatto compare in `GET /api/apps/briefing/artifacts` e il contenuto porta markdown, `openui-lang`, mermaid, HTML (sanificato dal renderer web), YouTube, link; notifica `artifact` ai membri non presenti (e soppressa con la presenza sul bersaglio); giornata vuota → l'artefatto esiste con «Niente di rilevante oggi»; seconda generazione stesso giorno → stesso artefatto aggiornato, nessuna seconda notifica. Test renderer `briefingRichRender.test.tsx`. Docs: `docs/spec/08-plugins.md` §«Caso di studio: il plugin Briefing» e README (app Briefing + e2e). Su master `bun run typecheck && bun test` verdi (1638 pass, 8 skip).
