---
id: 162
title: "Tab neutre, Sheet con Portal, Tooltip con Portal e via i 40 title= nativi"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [161]
milestone: M5
created: 2026-12-16
closed: 2026-12-16
---

## Question

Tre difetti misurati (`.scratch/analisi3/report.md`, Lista 2 #3, #4, #5):

1. **`panel.tabs` in `AppWorkspace.tsx`** sono `bg-accent` (rosso pieno): contraddicono
   l'invariante «il segmento attivo è neutro» e in Fitness si sommano a rail attivo e `+ Pasto`
   (4 rossi pieni). Su 390px le 4 linguette vanno a capo e `Metriche` resta orfano. Servono tab
   **neutre** (stile `SegmentedControl`), su una riga sola con `overflow-x-auto` su mobile, con
   semantica tablist corretta (frecce).
2. **`ResponsiveSheet.tsx`** non usa Portal e non blocca lo scroll del body; a 768×900 l'overlay del
   pannello fitness copre di **32 px** la sidebar aperta tagliando il bottone di collasso.
   → base su `Dialog` Radix dell'id 161 (Portal + scroll-lock), più auto-collapse della sidebar
   quando il pannello va in overlay (come già fa lo split).
3. **`Tooltip.tsx`** non usa Portal (viene tagliato da `overflow-y-auto`) e restano **fino a 40
   nodi con `title=` nativo** visibili su libreria/file (vietati da `DESIGN.md`).
   → `Tooltip` su `@radix-ui/react-tooltip` con Portal; sostituire tutti i `title=` visibili.

## Acceptance

- su `/fitness/allenamento` a 390×844 le linguette del pannello stanno su **una riga** scorribile,
  nessuna va a capo; la tab attiva non è rossa (screenshot chiaro/scuro, 390/1360);
- a 768×900 con il pannello aperto, la sidebar **non** è coperta (misura: `panel.left >= sidebar.right
  - 1` oppure sidebar collassata);
- `rg 'title="' web/src plugins/*/web` non trova attributi `title` su elementi dell'interfaccia
  (restano solo `title` dentro dati/API o `iframe`, se serve);
- i tooltip si vedono anche dentro un pannello scorrevole (Portal) e si aprono con tastiera;
- `bun run --cwd web typecheck`, `bun test`, `bun run ui:check --only=geometria`,
  `bun run gate:fourth-app` verdi; test per le tab (cambio + frecce) e per il tooltip (focus).

## Risks

- `panel.tabs` tocca `AppWorkspace.tsx`: NON si toccano pillola superfici, fascia, rail, maniglia.
- La sostituzione dei `title=` è larga (~40 punti): si fa per gruppi, con test su almeno il tooltip
  base; i componenti con `aria-label` già presente restano accessibili.

## Resolution

Chiuso il 2026-12-16 in `d480303`; deploy su `mate` (`index-Cle8U86Q.js`).
