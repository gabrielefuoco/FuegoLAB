---
id: 013
title: "Politica di modelli, sessioni e token"
label: wayfinder:grilling
status: open
assignee: null
blocked_by: []
milestone: M0
created: 2026-12-08
closed: null
---

## Question

Il transcript decide di **non** usare la compaction e di creare chat nuove invece di allungare il
contesto, per non pagare cache miss su OpenRouter/opencode-go. Restano da fissare i parametri.

Da decidere con la persona:

1. **Modello**: quale per `librarian`? diverso per `gym-coach` e `dietitian`? Si usa il default del
   provider o si fissa per agente (`modelOverride`)?
2. **`thinkingLevel`**: `low` per tutti (come nel transcript) o più alto per i consigli di lettura?
   Impatta latenza e costo.
3. **Compaction**: disattivata del tutto? E se una chat supera il contesto del modello, cosa succede —
   errore, taglio, o l'utente deve aprire una chat nuova?
4. **`lastContextTokens`**: cosa mostra il contatore `4.2k ctx`? I token dell'ultimo messaggio,
   la somma della sessione, o quelli del prompt inviato? La semantica va fissata, altrimenti il numero
   è decorativo.
5. **TTL del pool**: 10 minuti va bene? Con quale effetto sul costo di riavvio?
6. **Timeout**: quanto si aspetta una risposta prima di dichiarare errore? (una chiamata a Google Books
   può prendere 8 s, il turno intero 30–60 s)
7. **Semantica di stop** (vedi G-12): quando l'utente preme Stop, si interrompe l'LLM (`session.abort`)
   o si lascia finire e si butta la risposta? E quando il telefono perde la rete?

## Material

- `docs/source/transcript.txt:275-366` (ragionamento su cache/token), `:1086-1744` (pool, TTL)
- `docs/spec/01-core-backend.md`, `docs/spec/90-gaps.md` (G-12)

## Done when

Una riga in *Decisions so far* con: modello per agente, `thinkingLevel`, politica compaction, semantica
di `lastContextTokens`, TTL, timeout, semantica di stop.

## Risks

- Lasciare la compaction attiva «per sicurezza» è proprio ciò che l'utente non vuole: rischia di
  riassumere male le sfumature di gusto che servono ai consigli.

## Aggiornamento dalla ricerca sull'SDK (2026-12-08)

Letto l'SDK v1.8.0: `prompt()` concorrente **rigetta solo se non si sceglie** cosa farne. Esistono
`steer(text)` (entra dopo il turno assistant corrente e le sue tool call) e `followUp(text)` (entra
quando il run finisce il lavoro pendente), che restituiscono `"queued"` o `"handled"`.

Quindi `CHAT_BUSY` è una scelta di prodotto, non un limite tecnico. Le opzioni da mettere sul tavolo:

- **409 CHAT_BUSY** — prevedibile, semplice, la chat si comporta come una console;
- **`followUp()`** — il secondo messaggio si accoda e parte dopo: ottimo per «ah, e anche Solaris»;
- **`steer()`** — il secondo messaggio corregge il run in corso: potente e pericoloso (l'utente non
  capisce perché la risposta è cambiata a metà).

Da decidere anche: `session.setAutoCompactionEnabled(false)` è disponibile, quindi la compaction si
disattiva per davvero (non è solo «non la invochiamo»). E i token: `getContextUsage()` restituisce
`tokens: number | null` — il contatore deve gestire il `null` invece di mostrare `0`.
