---
id: 149
title: "Storage: via la quota, inbox svuotata con la chat, spazio usato nel pannello"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [131]
milestone: H2
created: 2026-12-11
closed: 2026-12-11
---

## Question

La decisione *Storage* ha stabilito: nessun limite di spazio (né aggregato né per workspace),
`inbox/` svuotata quando la chat viene cancellata, cifra "spazio usato" nel pannello File.
Oggi esiste `SANDBOX_QUOTA_MB` (2048) controllato solo in `bash`, e gli allegati copiati in
`<ws>/inbox/` restano per sempre.

## Material

- Review senior: Q9 (quota non applicata), Q16 §6 #5 (quota e inbox)
- `server/src/core/workspace/usage.ts` (`DEFAULT_QUOTA_MB`, `WorkspaceQuotaExceeded`),
  `server/src/core/sandbox/exec.ts` (unico punto di controllo),
  `server/src/core/attachments/routes.ts` (`stageAttachmentsForAgent`, `deleteChatAttachmentFiles`),
  `server/src/core/chat/routes.ts` (DELETE chat), `web/src/core/workspace/WorkspaceFilesSheet.tsx`,
  `.env.example`, `docs/spec/06-deploy.md`
- Ticket *Storage: quota aggregata, inbox dopo la cancellazione, retention dei file* (decisione),
  ticket *Backpressure SSE, I/O non bloccante e tetto ai turni concorrenti* (`workspaceUsage` async)

## Acceptance / Done when

- il controllo quota in `sandbox/exec.ts`, `WorkspaceQuotaExceeded` e `DEFAULT_QUOTA_MB` sono
  rimossi; `SANDBOX_QUOTA_MB` sparisce da `.env.example`, README e `06-deploy.md`;
- `workspaceUsage` resta **solo** per la lettura (asincrono, ticket 131), senza bloccare nulla;
- `DELETE /chats/:id` svuota anche i file copiati in `<ws>/inbox/` per gli allegati di quella
  chat (gli agenti con workspace), oltre a `uploads/` come oggi; i file con lo stesso nome
  prodotti dall'agente non vengono toccati;
- il pannello File mostra "Spazio usato: X MB (N file)" per il workspace selezionato, senza barra
  di quota né soglie;
- test: nessun errore di quota su `bash`/`write`/upload; cancellazione chat → `inbox/` senza i
  file di quella chat; il conteggio nel pannello corrisponde ai file su disco.

## Risks

- Svuotare `inbox/` è distruttivo: va fatto **solo** per i file copiati da quella chat (nome
  derivato da `attachmentId`), mai per tutto il contenuto della cartella.
- `workspaceUsage` cammina l'albero: senza quota resta una lettura su richiesta, non un controllo
  per ogni scrittura.
- Il pannello deve restare veloce su workspace grandi: limite ai nodi e indicatore "parziale".

## Resolution

Commit `9d47e3d`, integrato il 2026-12-11. Quota rimossa ovunque (`assertQuota`,
`WorkspaceQuotaExceeded`, `DEFAULT_QUOTA_MB`; `SANDBOX_QUOTA_MB` non era in `.env.example` né nel
README). `stagedAttachmentName`/`stagedAttachmentsDir` unificano staging e pulizia; `DELETE
/chats/:id` rimuove solo le copie in `inbox/` degli allegati di quella chat, non i file
dell'agente. `GET /workspace/usage` + pannello File con "Spazio usato: X MB (N file)", senza
barra. +8 test. Master 517 pass, build web ok.
