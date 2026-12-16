---
id: 209
title: "Modello per agente: la definizione lo dichiara (con fallback al globale), niente tetti di spesa"
label: wayfinder:task
status: open
assignee: null
blocked_by: []
milestone: M14
created: 2026-12-16
closed: null
---

## Question

Deciso nel grilling dei trasversali (2026-12-16): **un modello per agente** in v1. Oggi c'è un solo
`LLM_MODEL` globale, un `LLM_PROVIDER` globale e un `thinkingLevel` per agente; il contratto di
agente è in `BackendAgentDefinition` (`server/src/core/registry/types.ts`).

- **Dichiarazione**: la definizione d'agente (e `PluginAgentMeta`, se serve anche al client) può
  dichiarare un `model` facoltativo — es. il `video` usa un modello economico, l'`Insegnante` uno
  grosso. Senza campo → si usa il globale.
- **Risoluzione**: `modello dell'agente` → `LLM_MODEL` globale. Se l'utente può fare un override
  per agente dalle impostazioni, ha la precedenza (in v1: basta il default del plugin; l'override
  si aggiunge se lo chiedete — vedi la nebbia della mappa).
- **Provider**: resta globale (`LLM_PROVIDER`); cambia solo il nome del modello.
- Il modello effettivo scelto per l'agente si vede da qualche parte (log/telemetria o UI) per non
  indovinare.
- Test: la risoluzione (agente con modello, agente senza → globale) e che il valore arrivi alla
  sessione Pi dell'agente.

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
