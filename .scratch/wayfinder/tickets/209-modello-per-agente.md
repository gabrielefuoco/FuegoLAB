---
id: 209
title: "Modello per agente: la definizione lo dichiara (con fallback al globale), niente tetti di spesa"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M14
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling dei trasversali (2026-12-16): **un modello per agente** in v1. Oggi c'è un solo
`LLM_MODEL` globale, un `LLM_PROVIDER` globale e un `thinkingLevel` per agente; il contratto di
agente è in `BackendAgentDefinition` (`server/src/core/registry/types.ts`).

- **Dichiarazione**: la definizione d'agente (e `PluginAgentMeta`, se serve anche al client) può
  dichiarare un `model` facoltativo — es. il `video` usa un modello economico, l'`Insegnante` uno
  grosso. Senza campo → si usa il globale.
- **Risoluzione**: `model` dell'agente → `LLM_MODEL` globale. In v1 **solo il default del
  plugin**: nessun override dell'utente dalle impostazioni (si aggiunge dopo, senza cambiare il
  contratto).
- **Provider**: resta globale (`LLM_PROVIDER`); cambia solo il nome del modello.
- Il modello effettivo scelto per l'agente si vede da qualche parte (log/telemetria o UI) per non
  indovinare.
- Test: la risoluzione (agente con modello, agente senza → globale) e che il valore arrivi alla
  sessione Pi dell'agente.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `eec0bbf`): `PluginAgentMeta.model` e
`BackendAgentDefinition.model` (validati in shared e in `defineBackendApp`), risoluzione `model`
dell'agente → `LLM_MODEL` globale in `resolveAgentModelChoice()` di `providers/pi/adapter.ts`, log
`[model] app/agent: provider/modello (agente|globale)` e `ModelResolutionError` leggibile su modello
sconosciuto; nessun override utente in v1. Test: validazione shared/server, risoluzione pura,
sessione Pi reale con modello d'agente e fallback globale. `bun run typecheck && bun test` verdi
(1000 pass, 6 skip, 0 fail su master).

## Material

- `server/src/core/registry/types.ts:64` — `thinkingLevel` e la definizione d'agente
- `server/src/core/env.ts:162` — `LLM_MODEL`
- `server/src/core/providers/pi/adapter.ts` — dove si costruisce la sessione Pi (modello)
- `shared/src/plugin.ts` — `PluginAgentMeta`
- `plugins/fitness/server/index.ts` — un esempio di agente con `thinkingLevel`

## Acceptance / Done when

- Un agente può dichiarare un modello e lo usa; un agente senza modello usa il globale.
- Test verdi; nessun campo nuovo obbligatorio (i plugin esistenti restano validi).

## Risks

- I nomi dei modelli cambiano col provider: un nome sbagliato deve fallire in modo leggibile, non
  far partire una sessione muta.
