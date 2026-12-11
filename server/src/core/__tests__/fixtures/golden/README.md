# Golden transcript SSE — fixture

Ogni file `<id>.json` è l'**output atteso** di uno scenario scritto in
`server/src/core/__tests__/goldenTranscript.test.ts` (eventi SDK → SSE + righe DB).
Il confronto è esatto, dopo aver sostituito gli id casuali con segnaposto
(`<turnId>`, `<userMessageId>`, `<assistantMessageId>`, `<chatId>`).

## Rigenerare

```bash
cd server
GOLDEN_UPDATE=1 bun test src/core/__tests__/goldenTranscript.test.ts
```

Riscrive i JSON e il test passa. **Leggi il diff prima di committare**: se l'output è
cambiato per un motivo voluto (nuovo evento, payload diverso) si aggiorna la fixture e si
cita il perché nel messaggio di commit; se non è voluto, hai appena trovato una
regressione del protocollo SSE o della persistenza del turno.

Senza `GOLDEN_UPDATE` il test non scrive mai su disco: in CI un fixture mancante o
disallineato è un fallimento, non una scrittura silenziosa.

## Aggiungere un caso

1. aggiungi la voce in `GOLDEN_CASES` con `id`, `prompt`, `turns` (script degli eventi SDK);
2. `GOLDEN_UPDATE=1 bun test …` per creare il JSON;
3. rileggi il JSON prodotto: è la specifica che stai congelando.
