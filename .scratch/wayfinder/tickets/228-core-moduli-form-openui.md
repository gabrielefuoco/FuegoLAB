---
id: 228
title: "Core: moduli — l'agente chiede dati con un modulo OpenUI in chat e rilegge i valori"
label: wayfinder:task
status: open
assignee: null
blocked_by: []
milestone: M18
created: 2026-12-23
closed: null
---

## Question

L'onboarding del Nutrizionista (profilo, check-in) e qualunque app che debba farsi dare dei dati
oggi si fanno con una domanda per volta in chat; il pannello non deve avere form (chat-first, 226).
Serve un meccanismo **del Core**, per tutti gli agenti e tutte le app: l'agente propone un **modulo**
in chat come card HITL; l'utente lo compila (slider, selettori +/−, dropdown, chip, testo) e
conferma; i valori tornano all'agente.

## Material

- HITL: `server/src/core/hitl/{propose,routes,service,outcome,waits,tools}.ts` — `pending_actions`
  con `payload`/`result`; `hitl_status` / `hitl_wait`; nota di sistema all'inizio del turno dopo.
- Renderer HITL web: `web/src/core/hitl/{HitlCard,HitlCarousel}.tsx`; mappa `hitlRenderers` per i
  plugin → serve un renderer **del Core** per il tipo nuovo (come artefatti/widget).
- OpenUI: `web/src/core/widgets/{WidgetRenderer,OpenUIRenderer}.tsx`, `shared/src/openui/skill/SKILL.md`,
  componenti `@openuidev/react-ui` (Form, Input, Select, Slider, Radio, DatePicker — verificare cosa
  è davvero interattivo e come si intercetta il submit).
- Skill: `plugins/briefing/server/skill.ts` (`skillSeeds`), skill del Core
  `server/src/core/workspace/artefatti/SKILL.md`.
- Prototipo: `.scratch/proto/fitness-v2.html` — card «Il tuo profilo», «Come ti alleni?».

## Acceptance / Done when

1. Un tool del Core (`propose_form`, o nome equivalente) prende `title`, `subtitle?`, `ui` (OpenUI
   Lang), `submitLabel?`, `cancelLabel?` e crea una `pending_action` di tipo nuovo (es. `core.form`)
   con `payload: { ui, labels }`.
2. Un renderer **del Core** disegna la card in chat (titolo, sottotitolo, OpenUI dentro, campi con
   `id`): al submit raccoglie `{id: valore}` e conferma con `result: { values }`; «Annulla» →
   `rejected`.
3. L'agente rilegge l'esito con i meccanismi HITL esistenti (`hitl_status` / `hitl_wait` + nota di
   sistema), valori typed nel JSON.
4. Convenzione scritta + skill **`moduli`** seminata per tutti gli agenti (skill del Core), con 2–3
   esempi **validati** (provati a schermo, 390 px): questionario profilo (sesso, anno, altezza, peso,
   BF, passi, lavoro, allenamenti), check-in (peso, BF, energia 1–5, girovita, note), scelta pasto
   (slot, aderenza, ricetta).
5. Test: server (propose → conferma con `values` → leggibile; annulla; dedupe; payload enorme
   rifiutato); web (submit manda `{id: valore}`, annulla, la card si chiude dopo l'esito).
6. `bun run typecheck`, `bun test`, `bun run build:web` verdi; gli esempi della skill non rompono
   `widgets:check` (o il controllo equivalente).

## Risks

- OpenUI è un linguaggio di **resa**: prima di scrivere, verificare quali componenti sono
  interattivi e come si aggancia il submit; se nessuno lo fa, scrivere il ponte in `core/widgets`
  (stato controllato), senza forkare la libreria.
- Dentro la action card il widget non deve portare una seconda cornice (D5).
- Un modulo che non si compila è peggio di una domanda: senza esempio provato la skill non si chiude.
- Il modulo è raccolta dati, non una scrittura: i valori tornano all'agente, che poi propone (HITL)
  — tranne dove un handler esiste già.
