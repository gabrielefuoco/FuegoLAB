# Ticket · Estrarre i plugin in pacchetti npm

**Stato**: chiuso — plugin come pacchetti del workspace, registri per nome, validazione del contratto · **Dipende da**: contratto plugin (`shared/src/plugin.ts`,
`AppWorkspace`) — fatto
**Modalità scelta dall'utente**: pacchetti npm (non codegen, non runtime remoto)

## Obiettivo

`@personal-os/plugin-books` e `@personal-os/plugin-fitness` diventano pacchetti del
workspace con due entrypoint, così un plugin può vivere in un **repo separato** ed essere
consumato come dipendenza senza toccare il core:

```jsonc
// plugins/books/package.json
{
  "name": "@personal-os/plugin-books",
  "exports": { "./web": "./web/index.tsx", "./server": "./server/index.ts" }
}
```

```ts
// web/src/apps/registry.ts
import books from "@personal-os/plugin-books/web";
export const frontendApps = [books, fitness, note];
```

## Passi

1. `git mv web/src/apps/<id> plugins/<id>/web`, `git mv server/src/apps/<id> plugins/<id>/server`.
2. `package.json` per plugin; aggiungere `plugins/*` ai `workspaces` della radice.
3. Server: sostituire gli import relativi `../../core/...` con un alias (`@core/*`),
   aggiungendo `paths` ai tsconfig; gli import web `@/...` sopravvivono.
4. Vite: far risolvere i pacchetti del workspace (link in `node_modules`) e verificare
   che il build non li tratti come pre-bundled esterni.
5. Test: `bun test` deve risolvere gli alias anche per i file sotto `plugins/`
   (probabile tsconfig alla radice).
6. Docker: il contesto di build è la radice, quindi `plugins/` viaggia già; verificare
   che `bun install` crei i link dei workspace.
7. Documentare in `docs/spec/08-plugins.md` come si pubblica un plugin esterno
   (`file:`, git URL, registry privato) e come si aggiorna.

## Criterio di accettazione

- `bun run typecheck`, `bun test`, `bun run build:web` verdi.
- Deploy su `mate` con Libri e Fitness identici a prima (screenshot).
- Aggiungere un manifest finto non richiede di toccare `web/src/core` né
  `server/src/core`.
