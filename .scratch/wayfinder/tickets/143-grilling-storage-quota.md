---
id: 143
title: "Storage: quota aggregata, inbox dopo la cancellazione, retention dei file"
label: wayfinder:grilling
status: closed
assignee: null
blocked_by: []
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

Il senior segnala tre buchi che oggi non fanno danni solo perché i file sono pochi:

1. la quota è **per workspace** (`SANDBOX_QUOTA_MB`, default 2048) e controllata **solo** in
   `bash`, una volta al minuto; `write`, upload del pannello, `deliver_file` e lo staging degli
   allegati non la controllano;
2. non esiste un limite aggregato su `uploads/` (20 MB per allegato, nessun tetto per utente);
3. gli allegati vengono copiati in `<ws>/inbox/` e **restano lì** quando la chat viene
   cancellata: il workspace cresce per sempre. `deliver_file` duplica il file (workspace +
   storage allegati) senza cifra di merito.

## Material

- Review senior: [Q9 — Memoria, contesto e backpressure (P10)](../../../docs/reviews/senior-2026-12-11/Q9-memoria-contesto-e-backpressure-p10.txt) (quota non applicata) e §6 decisioni di prodotto #5 (quota e inbox)
- `server/src/core/workspace/usage.ts`, `server/src/core/sandbox/exec.ts` (unico punto di
  controllo), `server/src/core/attachments/routes.ts` (`stageAttachmentsForAgent`),
  `server/src/core/workspace/deliverTool.ts`
- Ticket *Allegati*, *Agenti che installano* (quota per workspace), *Cancellazione chat*

## Le decisioni da prendere

1. Quota aggregata per utente (`uploads/` + `workspaces/`)? Quale numero sul disco del mate
   (oggi 2 GB per workspace, senza tetto per gli allegati)?
2. Cosa succede al superamento: rifiuto con errore, avviso, o pulizia automatica delle
   installazioni (`lib/`, `node_modules/`, `.cache/`)?
3. `inbox/`: si svuota alla cancellazione della chat, resta come archivio dell'agente, o si
   svuota con una retention (es. 30 giorni)?
4. I file consegnati con `deliver_file` restano solo in `uploads/` (scaricabili) o anche nel
   workspace? Chi decide la copia?
5. L'utente vede da qualche parte quanto spazio sta usando?

## Acceptance / Done when

In `## Resolution`: quota (per workspace e aggregata), punto di enforcement, comportamento al
superamento, politica per `inbox/` e per i file consegnati, e se serve una vista "spazio usato".

## Risks

- Svuotare `inbox/` automaticamente può cancellare file che l'agente considera suoi: va detto
  nel prompt e nel pannello.
- La quota controllata in modo sincrono è ciò che il ticket 131 vuole togliere: la decisione deve
  dire *dove* applicarla, non solo *quanto*.
- Senza quota aggregata, un utente può riempire il disco del mate con 20 MB × N allegati.

## Resolution

**Nessun limite di spazio: né aggregato per utente, né per workspace.**

| Decisione | Scelta |
| --------- | ------ |
| Quota aggregata | no |
| Quota per workspace (2 GB) | **rimossa**: si toglie il controllo e `SANDBOX_QUOTA_MB` |
| `inbox/` alla cancellazione della chat | svuotata, insieme agli allegati |
| Spazio usato | mostrato nel pannello File come "usato: X MB (N file)" per workspace, **senza** barra di quota |
| Pulizia automatica | nessuna; resta `bun run reset:workspace` come comando manuale |

Note:

- `workspaceUsage` resta, ma solo per la cifra nel pannello (asincrono, ticket 131);
- il limite di 5 MB per **singola** scrittura del ticket 130 resta: è una guardia sul tool, non
  una quota;
- `WorkspaceQuotaExceeded` e il controllo una-volta-al-minuto in `sandbox/exec.ts` vanno
  rimossi, e `SANDBOX_QUOTA_MB` tolto da `.env.example` e dalla documentazione;
- i file consegnati con `deliver_file` restano sia in `uploads/` sia nel workspace: senza quota
  la duplicazione non ha un costo da contabilizzare.

Il disco del mate (~155 GB liberi) si gestisce a mano: la barra nel pannello serve a vedere la
crescita, non a bloccare.
