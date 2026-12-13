# Il prototipo degli agenti: rail a 56px e chat per agente

## Obiettivo (una frase)

Aggiornare il prototipo dev `/__dev/proto?variant=D` perché mostri la cornice di oggi **più il rail
degli agenti** deciso nel ticket 158, con dati finti — così si guarda il layout prima che sia vero.

## Cosa leggi

- `/.scratch/wayfinder/tickets/158-piu-agenti-nella-cornice.md` — il ticket, e la sezione
  «La decisione: due colonne».
- `web/src/core/proto/OpenBotProto.tsx` — il prototipo attuale (686 righe): varianti `A|B|C|D`,
  la `D` importa i componenti veri (`AppTopBar`, `AppSidebar`) con dati finti nel formato
  `ChatSummary`.

## Cosa fare

1. **Nuova variante `E`** (e lascia `D` com'è: è il reperto di quello che c'era):
   - **rail da 56px a sinistra** (`←` Launcher in alto, un bottone per agente con l'iniziale e il
     nome nel `title`, ingranaggio in fondo), poi la colonna cronologia da 240px, poi la chat;
   - **due agenti finti**: `Gym Coach · Palestra` e `Nutrizionista · Dieta`;
   - la **chip in top bar** cambia con l'agente selezionato (`Coach Palestra` / `Nutrizionista`);
   - la **cronologia è filtrata** sull'agente attivo: chat diverse per i due agenti;
   - `Nuova chat` crea per l'agente attivo (basta un contatore finto: nessun backend);
   - **a cronologia collassata resta solo il rail** (56px): è il punto del layout;
   - **telefono**: niente rail, e una **riga di avatar in cima alla sidebar a vista piena**.
2. **Controllo di spazio a 1024**: rail 56 + cronologia 240 + pannello 300 = 596 → restano ~430px
   di chat. Nel prototipo aggiungi una variante stretta (`?variant=E&w=1024`) o un bottone che
   simula la larghezza, e verifica che la chat resti leggibile. Se non regge, **dillo nel report**
   con il numero: è il rischio dichiarato del ticket.
3. **Screenshot** in `.shot-proto/`: desktop 1360 (agente A, agente B, cronologia collassata) e
   mobile 390 con touch (sidebar a vista piena con la riga di avatar).

## Vincoli

- Solo `web/src/core/proto/**` e la route dev in `web/src/App.tsx` **se** serve aggiungere la
  variante (la route esiste già: `?variant=E` deve funzionare senza toccare `App.tsx`).
- **Non toccare** `web/src/core/layout/**`, `shell.ts`, `AppWorkspace`, `AppSidebar`, `ChatWorkspace`:
  li sta modificando un altro slave in parallelo. Il prototipo **importa** l'esistente e, dove il rail
  non esiste ancora, lo disegna localmente nel file del prototipo (non in `layout/`).
- Il prototipo è dev-only e tree-shaken: non deve entrare nel build.
- Riusa i primitivi veri (`IconButton`, `Chip`, `ListRow`, `SegmentedControl`).

## Comandi

```bash
bun run typecheck
bun run build:web          # il prototipo non deve entrare nel bundle
```

## Cosa restituire nel report

1. File toccati.
2. Come si arriva alla variante `E` (URL esatto) e cosa mostra.
3. Screenshot (percorsi) desktop e mobile.
4. Il numero della prova a 1024: quanti px restano alla chat, e se è leggibile.
5. Esito dei due comandi.
6. Cosa NON hai fatto e perché.
