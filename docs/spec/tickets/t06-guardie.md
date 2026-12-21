# Ticket T06 · Guardie: famiglia per ruolo, contrasto, valori arbitrari

**Fase**: 1 · **Stato**: fatto — `048b894` · **Chi**: pi
**Dipende da**: T02, T03 · **Decisioni**: D1, D2, D10

## Obiettivo

Le regole nuove devono essere difese da qualcosa che le misuri (D10): `ui:check` non deve più
chiedere «una sola famiglia» (con il serif fallirebbe per costruzione), il contrasto deve essere un
test, i valori arbitrari devono essere un test.

## Perimetro file

`scripts/ui-invariants.ts` (controllo `famiglia` + eventuale controllo `raggi`), nuovo
`web/src/core/theme/__tests__/staticRules.test.ts`, `scripts/ui-invariants.ts` docstring,
`DESIGN.md` §Verifica (se T01 non l'ha già scritto così).

## Passi

1. **`famiglia` → `famigliePerRuolo`** in `scripts/ui-invariants.ts`: per ogni nodo di testo visibile
   (esclusi `[data-openui-devtools-root]`), la `font-family` calcolata deve essere una delle tre
   ammesse (`Newsreader Variable`, `Inter Variable`, `JetBrains Mono Variable`) — nessun
   `Arial`/`Segoe UI`/fallback di sistema visibile. In più la famiglia deve corrispondere **al ruolo**:
   classi `text-display|title|subtitle|reading` → serif; `text-body|meta|micro|field` → sans;
   `text-data` → mono; il resto (senza classe di ruolo) eredita il sans del body. Un nodo con
   `text-data` in sans o `text-title` in mono = violazione, con il dettaglio del nodo.
   Per i widget OpenUI (`[data-widget-shell]`, `[data-openui-theme]`) vale la sola regola delle tre
   famiglie ammesse (hanno ruoli propri).
2. **Controllo statico** (`staticRules.test.ts`, `bun test`): cerca in `web/src/**/*.tsx` e
   `plugins/*/web/**/*.tsx` le classi arbitrarie vietate: `text-[<numero>px]`, `rounded-[<numero>px]`,
   `bg-[var(--…)]`, `text-[var(--…)]`. Escludi `rounded-t-[…]` direzionali se già ammessi da DESIGN.md
   (anti-pattern #1) e i file di test. Fallisce con file:riga.
3. **Contrasto**: il test di T03 (`contrast.test.ts`) è già la guardia; qui aggiungi in
   `DESIGN.md` (se manca) la riga che dice dove sta e comanda `bun test`.
4. Esegui `bun run ui:check` su `--only=geometria` e riporta l'esito: se la famiglia fallisce su
   schermate non ancora migrate (fase 3–4), **documenta l'eccezione nel ticket di fase** (non
   disattivare la guardia): il criterio è che dopo la fase 3 e dopo la fase 4 sia verde.

## Criterio di accettazione

- `bun test` verde (incluso il nuovo `staticRules.test.ts`).
- `bun run ui:check --only=geometria` verde per il gruppo `famiglia` sulle pagine che montano solo
  cornice e widget (o violazioni elencate e attribuite a ticket di fase 3–4, non silenziate).
- `scripts/ui-invariants.ts` non contiene più la parola `unaSolaFamiglia` come criterio (rinominato).
