> **Superato da** `docs/spec/13-identita-editoriale-v2.md` (decisioni D1–D20) e `DESIGN.md` (identità editoriale v2). Resta come storia.

# 07 · Design definitivo A2.2

Nato dai prototipi (`.scratch/wayfinder/map-2-design.md`). Questa è la specifica da implementare: quando un
dettaglio è scritto qui, non si reinventa.

## I due ingredienti

**A2 · «carta morbida»** — colori, tipografia, ombre:

- canvas **crema chiarissimo** (`--bg-canvas`), superfici **quasi bianche** (`--bg-surface`), elevate
  leggermente più calde; in scuro: tinte scure **calde**, mai neri piatti.
- ombre **corte e diffusissime, colorate con la tinta del canvas**, mai nere (`0 1px 2px rgb(120 100 70 /
  .06)`, `0 8px 24px -12px rgb(120 100 70 / .18)`).
- tipografia: sans di sistema; titoli **extralight** con tracking stretto; corpo 15–16 px, `leading-relaxed`.
- hairline solo dove serve un confine netto (tabelle, card HITL in attesa). Separazione normale: **colore**.

**A3 · forme** (solo le forme, non i colori):

- righe della libreria come **capsule** (raggio pieno o 24 px) separate da 6–8 px di spazio.
- chip, bottoni, badge, segmented: **pillole**.
- voto in un **cerchio tinto** (numero grande, `/10` piccolo accanto); stepper a **capsula**.
- copertina/avatar con angoli pieni; niente angoli vivi tranne tabelle.

**Accento visibile** — requisito esplicito: l'accento deve leggersi sui bottoni primari, sul segmento attivo,
sui badge e sul focus ring. In chiaro `#197449`, in scuro `#5CC48B`. Contrasto verificato in
`docs/research/readability-report.md`.

## La top bar (una sola, per tutti i workspace)

**Una riga**, ~56–64 px, con il controllo del pannello **dentro la barra**:

```
[← FuegoLAB]  Libri  (Libraio)              [ Chat | Libreria (10) ]  [↺] [◐] [+]
     pillola      text-2xl  badge pillola          segmented a pillola    pillole icona
     ↑ tagline in text-xs sotto il titolo, solo desktop
```

- **Segmented a pillola `Chat | Libreria (n)`**: su **desktop** apre e chiude il pannello libreria; su
  **mobile** cambia tab. Un controllo, due comportamenti, nessuna ambiguità — è la scelta dell'utente.
- Il segmento attivo usa `--accent` (sfondo) con `--accent-fg`, quindi l'accento è sempre visibile.
- Niente filetto sotto la barra: separa il colore.
- Il badge dell'agente è una pillola `accent-soft`/`accent`; con più agenti mostra quello della chat attiva.

## Il pannello libreria — trascinabile, con soglia

- **Aperto/chiuso** dal segmented (e da `L` su desktop, `Esc` per chiudere).
- **Trascinabile** dal bordo sinistro (`cursor-col-resize`, maniglia visibile di 4–6 px, area di presa 12 px):
  larghezza da **360 a 820 px**, con la chat che si **restringe** anziché essere coperta. Larghezza
  **ricordata** per sessione.
- **Soglia automatica**: se la larghezza supera `min(760 px, 55% dello spazio di lavoro)`, la **chat
  scompare** e la libreria prende tutto lo spazio (full screen). Scendendo sotto la soglia, la chat
  **riappare** esattamente con la larghezza di prima. La transizione non deve far saltare il layout.
- **Sempre reversibile**: con chat nascosta restano visibili il segmented e la maniglia (o `Esc`), quindi
  non ci si chiude fuori.
- **Tastiera**: frecce ←/→ con la maniglia a fuoco cambiano la larghezza di 20 px; `Home`/`End` vanno ai
  limiti.
- Sotto **1024 px** il pannello è **overlay** a piena altezza (la chat è già stretta); su mobile resta la tab.
- La libreria dentro il pannello: righe-capsula; se il pannello è largo abbastanza (>560 px) può passare a
  **due colonne** (come nella A2.2c), soglia dichiarata nel codice.

Quando la chat è visibile accanto al pannello, è una **colonna di lettura** (`max-width: 72ch`) centrata
nello spazio che le resta: non si allarga a 1400 px.

## Flessibilità per app (la richiesta «a volte rigido, a volte focus»)

- `FrontendAppManifest.workspaceLayout: "focus" | "split" | "tabs"` — default dichiarato dall'app.
  **Libri = `focus`**. Un'app che deve mostrare due cose insieme nasce `split`; una che vuole una cosa per
  volta nasce `tabs`.
- Il segmented dell'utente **sovrascrive** il default, e la scelta è ricordata per app (`localStorage`).
- Il Core implementa i tre layout una volta sola; l'app non reimplementa il proprio.

## Mobile

Invariato rispetto a oggi: una vista per volta, tab in basso (o segmented in barra, dove c'è), input
incollato sopra la tastiera, `100dvh` con safe-area.

## Cosa buttare

- Il prototipo: `web/src/prototype/**`, la rotta `/prototype`, il parametro `?v=`, le varianti A, A1, A2, A3,
  M, A2.2a/b/c e le shell. Il main tiene solo il risultato.
- La bottom bar a due tab su desktop (dove c'è il segmented).

## Come si verifica

1. `typecheck`, `test`, `build` verdi; nessuna occorrenza di `prototype` nel bundle servito.
2. Screenshot chiaro/scuro di `/`, `/login`, `/books`, `/fitness` a 390×844 e 1280×900.
3. Prova reale sul mate dal telefono: aprire la libreria, trascinarla, superare la soglia (chat che sparisce),
   tornare indietro (chat che riappare), ricaricare (larghezza e stato ricordati).
4. `grep` di `"?v="` e `"/prototype"` → zero risultati in `web/src`.
