---
id: 118
title: "Skill per agente: riusare il caricatore di Pi con disclosure progressiva"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [117]
milestone: D3
created: 2026-12-10
closed: 2026-12-10
---

## Question

Ogni agente deve poter avere procedure sue (skill), scoperte per nome e descrizione e
lette solo quando servono. Il SDK implementa già la specifica Agent Skills: quanto serve
per usarle, e dove devono stare i file?

Vincoli decisi dall'utente: **nessun sottosistema di memoria** — il workspace più le skill
bastano, e «ricordarsi» è una skill o un'aggiunta al system prompt. L'agente ha libero
accesso al suo workspace, **può scrivere nuove skill**, e le singole parti si possono
blindare. Tutto disattivabile.

## Material

- `dist/core/skills.d.ts` del SDK:
  `loadSkills({ cwd, agentDir, skillPaths, includeDefaults })` →
  `{ skills, diagnostics }`, e `formatSkillsForPrompt(skills, "read")` che produce il
  blocco XML con **solo** nome, descrizione e path.
- `parseSkillBlock` per `/skill:nome`, con argomenti accodati come richiesta.
- Frontmatter: `name`, `description`, `disable-model-invocation`.
- Il nostro `read` (confinato) è il tool che carica il corpo della skill.
- `docs/skills.md` del SDK: le descrizioni sono il router; «Helps with PDFs» non basta.

## Path (decisi dal ticket 117)

```
data/workspaces/<userId>/<agentId>/skills/<nome>/SKILL.md
```

Più, se serve una skill condivisa fra agenti: `data/workspaces/<userId>/_shared/skills/`.

## Lavoro

1. Caricare le skill dell'agente con `loadSkills` (path = workspace dell'agente) e
   iniettare `formatSkillsForPrompt(...)` nel system prompt, accanto al prompt del plugin.
2. Estendere il guardiano di `read` a `workspace/<agent>/skills/**` in **sola lettura**;
   `write` resta vietato lì se la cartella è blindata.
3. Trigger esplicito `/skill:nome` nella chat: il messaggio viene espansi dal SDK e il
   corpo della skill entra nel turno.
4. Diagnostica leggibile: una skill con frontmatter invalido non deve rompere il turno, ma
   comparire come avviso.
5. Interruttori: skill disattivabili per agente; un agente può avere `skills: "readonly"`.

## Acceptance / Done when

- Una skill posata a mano viene **scoperta** (nome e descrizione nel prompt) e usata dal
  modello solo quando pertinente — verificabile dai log del turno (il tool `read` apre
  `SKILL.md` solo in quel caso).
- `/skill:nome` la forza anche senza che il modello la scelga.
- L'agente scrive una nuova skill nel suo workspace e dalla conversazione successiva la
  vede (dopo riavvio sessione, visto che il caricamento avviene alla creazione).
- Una skill rotta produce un avviso, non un errore fatale.
- `typecheck`, `test`, build, deploy verdi.

## Risks

- Il contesto cresce con il numero di skill: serve un tetto e una rassegna periodica, o le
  descrizioni mangiano token utili.
- Se l'agente scrive skill da sé senza conferma, il prompt può essere manipolato da
  contenuti letti (prompt injection). Da qui l'opzione `skills: "readonly"`.

## Resolution

Riusato il caricatore del SDK: `loadSkills({ cwd, agentDir, skillPaths, includeDefaults: false })`
e `formatSkillsForPrompt(skills, "read")`. Nessun formato nuovo: si segue la specifica
Agent Skills (`SKILL.md` con `name` e `description`).

- Cartella: `data/workspaces/<userId>/<agentId>/skills/<nome>/SKILL.md`, più
  `_shared/skills` accanto se esiste.
- Il blocco con nome + descrizione si **accoda al system prompt dell'agente**: serve
  perché `systemPromptOverride` sostituisce l'intero prompt, quindi la sezione skill del
  SDK andrebbe persa (verificato nel loro `resource-loader.js`).
- `/skill:nome richiesta` viene espanso da noi: il corpo del `SKILL.md` (senza frontmatter)
  va davanti alla richiesta. Il messaggio **salvato** resta quello scritto dall'utente:
  l'espansione vale solo per il turno.
- Una skill rotta produce un avviso in console, non un turno fallito.
- Le skill si caricano alla **creazione della sessione**: una skill scritta durante una
  conversazione si vede dalla chat successiva (documentato).

Verificato in produzione con una skill di prova che impone un marcatore:
- il modello, interrogato, **elenca nome e descrizione** della skill e cita il contenuto
  del `SKILL.md` che ha aperto con `read` (disclosure progressiva reale);
- `/skill:riordino-prova ciao` → la risposta **inizia con PROVASKILL:**, cioè il corpo è
  stato iniettato anche senza che il modello la scegliesse.

Resta aperto: nessun tetto al numero di skill (le descrizioni occupano contesto) e
l'auto-scrittura di skill da parte dell'agente è permessa solo con `skills: "readwrite"`.
