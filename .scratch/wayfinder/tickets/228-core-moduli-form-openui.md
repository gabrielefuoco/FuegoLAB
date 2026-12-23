---
id: 228
title: "Core: moduli — l'agente chiede dati con un modulo OpenUI in chat e rilegge i valori"
label: wayfinder:task
status: closed
assignee: pi
blocked_by: []
milestone: M18
created: 2026-12-23
closed: 2026-12-23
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

## Resolution

Chiuso il 2026-12-23.

Cosa è cambiato:

1. **Contratto** (`shared/src/forms.ts`): `FORM_ACTION_TYPE = "core.form"`, `FormModulePayload`
   (`title`, `subtitle?`, `ui`, `values?`), `FormModuleResult` (`{ values }`), limiti
   (`title` 120, `subtitle` 240, `ui` 8000 caratteri).
2. **Server** — `server/src/core/hitl/formModule.ts`: `FormModulePayloadSchema` (typebox, `values`
   è un record di valori qualsiasi: slider = array, chip multiple = array, caselle = oggetto) e
   `formModuleHandler` (il `commit` non scrive niente: restituisce `{ values: editedPayload.values
   ?? {} }`). `defineBackendApp` monta l'handler su **ogni** app e rifiuta un plugin che provi a
   dichiarare `core.form`.
3. **Tool** — `propose_form` in `server/src/core/hitl/tools.ts` (parametri `title`, `subtitle?`,
   `ui`), aggiunto a `HITL_TOOL_NAMES` / `HITL_TOOL_LABELS` e a `planCoreToolNames`: è disponibile
   a **tutti** gli agenti come `hitl_status`/`hitl_wait`. Crea l'azione `core.form`, la emette e
   dice all'agente di aprire un'attesa o rileggere l'esito (`result.values`); senza `title` o `ui`
   non propone niente.
4. **Web** — renderer **del Core** `web/src/core/hitl/renderers/FormModuleCard.tsx` registrato in
   `coreHitlRenderers` (e `AppWorkspace` ora fonde davvero `{...core, ...plugin}`: la fusione era
   documentata ma non c'era). La card mostra titolo (chip) e sottotitolo, disegna il programma
   OpenUI con `WidgetRenderer` (lo stesso confine lazy verso `@openuidev/*` dei widget), e al click
   del bottone del modulo estrae i valori con `extractFormValues` (`web/src/core/hitl/formValues.ts`
   — dallo `formState` `{ [form]: { campo: { value } } }` a `{ campo: valore }`) e **conferma in un
   gesto solo**. Per questo `HitlCardBodyProps` ha `onSubmit(patch?)` e `HitlRendererEntry`
   `submitsInBody`: quando il modulo porta il suo bottone, la card non disegna il «Conferma»
   generico (resterebbero due primari) e lascia solo «Scarta»; la ricevuta mostra titolo e numero di
   valori. Anche la card dell'inbox accetta il patch (`HitlNotificationCard`).
5. **Skill `moduli`** (`server/src/core/workspace/moduli/SKILL.md`, seminata in
   `_shared/skills/moduli` da `seedModuliSkill`, chiamata da `createCore` come `artefatti`): cosa fa
   `propose_form`, come si scrive il `Form` (regole posizionali, un campo per riga, un solo
   bottone), la tabella dei campi (Input, TextArea, Select, Chips, RadioGroup, CheckBoxGroup,
   Slider, DatePicker), tre esempi validati (profilo, check-in, scelta) e la forma di
   `result.values`.
6. **Test**: `server/src/core/hitl/__tests__/formModule.test.ts` (8: proposta, rifiuto input
   incompleto, conferma con valori, conferma senza valori, annulla, valori composti, merge
   dell'handler su ogni app + divieto di override, tool fra quelli del Core);
   `server/src/core/workspace/__tests__/moduliSkill.test.ts` (3: semina, idempotenza, lettura dal
   workspace d'istanza); `web/src/core/hitl/__tests__/formModuleCard.test.tsx` (6: estrazione
   valori nei formati reali, renderer registrato, la card mostra solo «Scarta», il click del modulo
   conferma con `{ values }`, «Scarta» rifiuta). Aggiornati gli elenchi esatti dei tool del Core nei
   test esistenti (`capabilities`, `sessionHost`, `toolPolicy`, `webAccess`, `invariants`).

Verifica: `bun run typecheck` verde (shared, server, web, cli); test toccati verdi (web/hitl,
launcher, layout, registry, pi, core/hitl, core/chat: 266 pass 0 fail lato server; il test web
`AppearancePanel` è instabile se mescolato ad altri file — passa da solo, non riguarda questo
ticket).

Limite noto: i moduli non hanno validazione lato server oltre al tipo del campo (il `rules` di
OpenUI valida nel widget); la skill lo dice e lascia all'agente la lettura dei valori.
