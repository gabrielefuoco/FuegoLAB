# Personal OS multi-agente

Piattaforma self-hosted: una PWA con un **Launcher** di app, ognuna con uno o più **agenti Pi**
conversazionali e tool propri. Stesso Core per tutte: chat multi-sessione, HITL «Propose & Commit»,
design system, autenticazione multi-utente.

| App     | Agenti                            | Cosa fa                                              |
| ------- | --------------------------------- | ---------------------------------------------------- |
| Libri   | `librarian`                       | registra letture con voto 1–10, consiglia titoli      |
| Fitness | `gym-coach`, `dietitian`          | palestra (1–10 RM, RPE, fatica) + dieta (macro)       |
| CLI     | —                                 | accesso ai domain service per agenti AI esterni       |

## Stato

**Progettazione.** Il codice non è ancora scritto: la mappa di lavoro e i ticket sono in
`.scratch/wayfinder/`.

| Dove | Cosa |
| ---- | ---- |
| `.scratch/wayfinder/map.md` | la mappa: destinazione, decisioni prese, nebbia, fuori scope |
| `.scratch/wayfinder/tickets/` | 31 ticket con dipendenze |
| `docs/spec/` | la specifica normalizzata (core, libri, fitness, cli, web, deploy) |
| `docs/spec/90-gaps.md` | **cosa nel materiale di partenza è sbagliato o manca** |
| `docs/source/transcript.txt` | il documento originale (108 pagine), indicizzato per riga |
| `docs/reviews/` | le review incrociate del piano |

## Comandi

```bash
bash .scratch/wayfinder/frontier.sh    # cosa si può prendere adesso
```

Sviluppo (quando ci sarà il codice): `bun install`, `bun run dev:server`, `bun run dev:web`,
`bun run db:migrate`, `bun test`.

Richiede Bun ≥ 1.4 (su Windows: `~/bin/bun.exe`, non installabile via winget — vedi ticket
*Ambiente di sviluppo*).

## Deploy

Container Docker sul server di casa (`mate`), dietro Tailscale. Dettagli in `docs/spec/06-deploy.md`.
