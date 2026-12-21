# Ticket T17 · Web, widget e rifinitura: derivazione desktop, ponte OpenUI, verifica finale

**Fase**: 5 · **Stato**: fatto — `questo commit (T17)` · **Chi**: pi
**Dipende da**: T10–T16 · **Decisioni**: D1, D2, D8, D19, D20

## Obiettivo

Chiudere la derivazione web/desktop (D20) e far passare tutte le guardie sulle 4 viste × 2 polarità;
rigenerare il ponte OpenUI sui nuovi ruoli; togliere gli ultimi residui della vecchia identità.

## Perimetro file

`scripts/gen-openui-theme.ts` + `web/src/core/theme/openui-bridge.css` (rigenerato),
`web/src/core/theme/openui-containment.css`, `web/src/core/markdown/markdown.css`,
`web/src/core/widgets/**` (token/raggi/tipografia), `web/src/core/layout/**` (ritocchi desktop),
`scripts/ui-invariants.ts` (aggiunte solo se serve), `DESIGN.md` (allineamento finale),
`.scratch/` per gli screenshot di verifica.

## Passi

1. **Ponte OpenUI**: aggiorna `gen-openui-theme.ts` perché mappi i ruoli nuovi (heading→serif/title,
   body→sans, code→mono, caption→meta/data) e rigenera `openui-bridge.css`. Verifica a schermo
   `/__dev/widgets` e un artefatto con widget su telefono e desktop.
2. **Residui**: `rg "rounded-pill|rounded-composer|data-accent|data-theme|JetBrains Mono Variable.*body"`
   su `web/src`, `plugins/*/web`; quanto resta va convertito o giustificato in un commento.
3. **Desktop**: rivedi Home (`max-w-5xl`, Fissati a 4 colonne, directory e chat recenti affiancate),
   Libreria (griglia a più colonne), artefatti, itinerario, chat (52rem/68ch invariati), lettore.
   Screenshot in `.scratch/identita-v2/` a 390, 768, 1024, 1360 nelle due polarità.
4. **Verifica completa**: `bun run ui:check` verde su 4 viste × 2 temi (adatta `TEMI` a due polarità
   rappresentative: Alabastro e Grafite, oppure tutti gli stop se il tempo lo permette);
   `bun test`, `bun run typecheck`, `bun run build:web` verdi.
5. **Docs**: chiudi i ticket con stato «fatto» e riferimento ai commit; `DESIGN.md` non deve avere
   contraddizioni residue (D19).
6. Nessun deploy.

## Criterio di accettazione

- Tutti i comandi di verifica verdi; `ui:check` senza violazioni su 4 viste (almeno Alabastro e
  Grafite; le altre 8 posizioni coperte dal test di contrasto).
- Gli screenshot esistono e sono leggibili.
- `rg` dei residui restituisce solo righe commentate/giustificate.
- Ticket T01–T16 aggiornati con lo stato.
