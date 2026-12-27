---
id: 242
title: "Fitness: il client web passa ?instance= (le viste leggono solo la Palestra di default)"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: []
milestone: M18
created: 2026-12-23
closed: 2026-12-27
---

## Question

Le rotte del plugin Fitness risolvono l'istanza da `?instance=` (o dall'istanza di default
«Palestra», vedi `plugins/fitness/server/index.ts`), e i dati sono per istanza (`instance_id`,
mappa 12). Ma **nessuna chiamata del client web Fitness passa `?instance=`**: `fitnessApi.ts`
chiama `/api/fitness/...` nudo. Se un utente ha più di un'istanza Fitness (in locale ce ne sono 3
di test), pannello e chat leggono e scrivono solo la «Palestra» di default; le altre — con i loro
profili, piani e allenamenti — restano invisibili dalla UI. La chat, dal canto suo, è legata
all'istanza della sessione: se la chat attiva è su un'altra istanza, pannello e agente guardano
due posti diversi.

## Material

- `plugins/fitness/web/fitnessApi.ts` (tutte le funzioni `apiRequest("/api/fitness/...")`),
  `plugins/fitness/web/FitnessApp.tsx`, `PalestraPanel.tsx`, `NutrizionePanel.tsx`,
  `fitnessQueryKeys` in `web/src/core/data/keys.ts` (oggi chiave per **utente**, non per istanza).
- `plugins/fitness/server/index.ts` (risoluzione `?instance=`), `gymService.ts` / `dietService.ts`
  (tutti i metodi prendono `instanceId`).
- Come il guscio risolve l'istanza attiva: `web/src/core/layout/*`, `web/src/core/data/*`
  (istanze dell'app), `plugins/fitness/web/manifest.ts`.

## Acceptance / Done when

1. Le viste del pannello Fitness (Oggi, Piano, Ricette, Corpo, Allenamento, Storico, Metriche)
   leggono e scrivono sull'**istanza attiva** del guscio: ogni chiamata passa `?instance=<id>`.
2. Le chiavi di query includono l'istanza (cambiare istanza non mostra i dati della precedente);
   indirizzo/route coerente con l'istanza attiva.
3. Se l'utente ha una sola Palestra, il comportamento di oggi non cambia (nessuna regressione nei
   test esistenti; `?instance=` può essere l'id di default).
4. Test web: due istanze con dati diversi → il pannello dell'istanza B mostra i dati di B; server
   già coperto (CRUD per istanza).
5. `bun run typecheck`, `bun test` verdi.

## Risks

- Toccare `fitnessApi.ts` significa toccare **tutti** gli hook delle viste: va fatto con un
  contesto/parametro chiaro, non con una variabile globale muta.
- Il pannello non riceve props (`panel.component` nel manifest): l'istanza attiva arriva dal
  guscio (stesso canale della chat) o da un context del plugin.

## Resolution

Chiuso il 2026-12-27. `useActiveFitnessInstance` delega a `useActiveInstance("fitness", …)` del
Core (stessa fonte del guscio: URL, localStorage, lista istanze) con flag `ready`;
`withInstance` in `fitnessApi.ts` passa `?instance=<id>` a tutte le 18 funzioni API e le 7 viste
(Oggi, Piano, Ricette, Corpo, Allenamento, Storico, Metriche) lo leggono dal hook, con
`enabled: ready`. `fitnessKeys(userId, instanceId?)` in `web/src/core/data/keys.ts` separa per
istanza (`["fitness", userId, "instance", id, …]`) mantenendo la root utente per
`surfaceRoots`/invalidazione. `PalestraPanel`/`NutrizionePanel` fanno keying dello stato UI
su `instanceId`, cambiare istanza azzera fogli/timer/filtri. Test: due istanze nel vero
`AppWorkspace`, cambio dal rail, `?instance=` su letture e mutazioni, lista vuota → default
«Palestra». Verifica: typecheck 0, `bun test plugins/fitness web/src/core/data` 150 pass,
`build:web` verde. Nessuna UI nuova, nessuna modifica server.
