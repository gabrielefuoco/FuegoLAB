---
id: 130
title: "ToolPolicy fail-closed, realpath symlink-safe e limite di scrittura"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H2
created: 2026-12-11
closed: 2026-12-11
---

## Question

I tool del core sono confinati con `isInsideWorkspace` (confronto di path risolti) ma:

- non c'è un limite di dimensione per singola `write` (un `write` da 500 MB è possibile);
- `isInsideWorkspace` non risolve i **symlink**: un link dentro il workspace che punta fuori
  passa il controllo e il file finisce altrove;
- non esiste una policy per agente su *dove* si può scrivere (oggi `write` può sovrascrivere
  `inbox/` e `skills/` se il toolbox lo consente);
- non c'è una diagnostica dei tool effettivi per agente.

## Material

- Review senior: [Q8 — Superficie dei tool: fail-closed o fail-open?](../../../docs/reviews/senior-2026-12-11/Q8-superficie-dei-tool-fail-closed-o-fail-open.txt) (`ToolPolicy`, `assertRealPathUnder`, `DEFAULT_MAX_WRITE_BYTES`,
  `resolveRealPathUnder`)
- `server/src/core/workspace/tools.ts` (`createWorkspaceWriteTool`),
  `server/src/core/workspace/paths.ts` (`isInsideWorkspace`),
  `server/src/core/workspace/deliverTool.ts`, `server/src/core/attachments/readTool.ts`
- `server/src/core/pi/paths.ts` (`safeResolveUnder`)
- Ticket *Agenti che installano* (toolbox e workspace)

## Acceptance / Done when

- `ToolPolicy` per agente (`writableDirs`, `deniedWriteDirs`, `maxWriteBytes`,
  `hitlToolNames`) risolta in `PiSessionHost.acquire` e applicata da `read`, `write`,
  `deliver_file` e `bash` (cwd);
- `assertRealPathUnder(root, target)`: `fs.realpathSync` sulla **directory padre esistente più
  vicina**, poi confronto; usato in lettura, scrittura e consegna;
- `write` rifiuta oltre `maxWriteBytes` (default 5 MB) con errore esplicito, non troncando;
- default **fail-closed**: scrivibili `notes/`, `scripts/`, `out/`; `inbox/` in sola lettura;
  `skills/` secondo il toolbox (la decisione sul default di file-editor è nel grilling
  *Sandbox: fiducia, egress, root, docker.sock, ruoli, skills*);
- endpoint o comando di diagnostica che elenca i tool effettivi e le aree scrivibili per agente;
- test: symlink che punta fuori → rifiutato in read/write/deliver; `write` oltre limite →
  rifiutata; `inbox` in scrittura → rifiutata; `skills` in scrittura → dipende dal toolbox.

## Risks

- `realpathSync` su path inesistenti lancia: va gestito risolvendo il parent esistente.
- Bloccare `inbox` in scrittura cambia il comportamento di file-editor (che oggi può
  sovrascrivere): è voluto, ma va scritto nel prompt dell'agente.
- Non introdurre policy implicite non documentate: il modello deve sapere cosa può fare.

## Fatto

`core/pi/toolPolicy.ts` (`AgentToolPolicySpec`, `ResolvedToolPolicy`, `defaultToolPolicy`,
`resolveAgentToolPolicy`, `assertRealPathUnder`, `guardWorkspaceWrite`, `describeWritableAreas`),
risolta in `PiSessionHost.createSessionForTurn` e applicata da `read`, `write`, `deliver_file`;
`write` rifiuta oltre `maxWriteBytes` (5 MB) senza troncare; `inbox/` è in sola lettura per tutti,
`skills/` scrivibile solo con `skills: "readwrite"`; diagnostica in
`GET /api/apps/:appId/agents/:agentId/capabilities` (`inspectAgentPolicy`). Test:
`core/pi/__tests__/toolPolicy.test.ts` e `capabilities.test.ts`. La descrizione del tool `write`
dichiara al modello aree e tetto (`describeWritableAreas`), quindi niente policy implicita.

## Residuo

- **Allowlist per invocazione e assert pre-turno** (alternativa B completa della review Q8): oggi il
gate resta `sameToolSet(session.getActiveToolNames(), allowedToolNames)` **all'apertura** del turno.
È fail-closed, ma un core tool nuovo aggiunto in `sessionHost` entra comunque per tutti gli agenti:
serve `wrapToolsWithPolicy` + `assertTurnToolSurface` prima di `prompt()`.
- **La radice del workspace non è scrivibile** (allowlist): se un plugin scrive file in radice va
portato in `out/` o deve dichiarare `policy.writableDirs`.
- **`hitlToolNames` è solo dichiarativo**: nessun enforcement (fuori scope, engine HITL).
- `realpathSync` è sincrono, un syscall per componente: se diventa caldo, cache per-turno del
`realpath` della radice (il `realpath(root)` è già l'unico costo fisso per chiamata).
- Nessun override d'ambiente per `maxWriteBytes`: si dichiara per agente, non globalmente.

## Resolution

Commit `ad8798d`, integrato il 2026-12-11. `ToolPolicy` fail-closed per agente (`notes/`,
`scripts/`, `out/` scrivibili; `inbox/` sempre negata; `skills/` secondo il toolbox, `file-editor`
resta `readwrite`), `assertRealPathUnder` con `realpath` del parent esistente più vicino, limite
5 MB per `write`, guardie su `read`/`write`/`deliver_file`/cwd di `bash`, diagnostica
`capabilitiesRoutes`. +26 test (symlink, limite, inbox, skills, bash). `typecheck` pulito,
390 pass + 2 skip su master.
