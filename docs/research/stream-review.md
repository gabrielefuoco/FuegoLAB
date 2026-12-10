# Stream Review — Turno ordinato a parti (`thinking` / `tool` / `text`)

## Tipo `StreamPart` (`shared/src/sse.ts`)
```ts
export type StreamPart =
  | { kind: "thinking"; text: string; done?: boolean }
  | { kind: "tool"; id: string; name: string; label: string; status: "running" | "done" | "error" }
  | { kind: "text"; text: string; done: boolean };
```
- `reduceStreamParts` apre una nuova parte `text` al primo `text_delta` dopo un `tool` o un `thinking` (e viceversa per `thinking`), chiudendo le parti precedenti con `done: true`.

## Eventi SSE aggiunti (`shared/src/sse.ts`, `sseParser.ts`, `routes.ts`)
- Additivi dentro `SseEvent`: `thinking_start {}`, `thinking_delta { delta }`, `thinking_end { content? }`.
- Mappati in `routes.ts` da `message_update.assistantMessageEvent` (`thinking_start` / `thinking_delta` / `thinking_end`); i client che non li ricevono restano pienamente compatibili.
- In `useChatStream`, un timer di attesa (`PROVIDER_WAIT_THRESHOLD_MS = 1500` ms) mostra `Sta pensando…` se il provider tarda senza eventi attivi.

## Persistenza e lettura del formato vecchio (`routes.ts`, `shared/src/apps.ts`)
- I nuovi turni con `thinking`, `tool` o segmenti multipli salvano `chat_messages.toolSummaryJson` come `{"parts": StreamPart[]}` (nessuna nuova colonna, nessuna migration).
- `parseToolSummaryJson(raw)` accetta sia il formato nuovo `{ parts }` (derivando anche `toolSummary` per retrocompatibilità) sia il formato legacy ad array piatto `[{ toolName, ok }]` (popola `toolSummary` con `parts: null`, renderizzato in `ChatWorkspace`).

## Trascrizione turno reale (`opencode-go/deepseek-v4.1-flash`, `curl -N` + Playwright)
Prompt: `registra Solaris voto 9` (`chatId: 46f5c7c6-cea6-4061-a184-7da7aa32ae83`):
1. `turn_start`
2. `thinking_start` → `thinking_delta`* ("The user wants to register Solaris with rating 9...") → `thinking_end`
3. `tool_start` (`get_library`, `search_books`) → `tool_end` (`ok: true` / `ok: false`)
4. `thinking_start` → `thinking_delta`* → `thinking_end` → `tool_start`/`tool_end` (`search_books`, retry)
5. `thinking_start` → `thinking_delta`* → `thinking_end` → `tool_start` (`propose_book_actions`) → `hitl_proposed` → `tool_end` (`ok: true`)
6. `text_delta`* ("Fatto: ho preparato la scheda di conferma...") → `turn_end` (`contextTokens: 3041`)

Screenshot: [stream-meta-chiaro.png](stream-meta-chiaro.png), [stream-meta-scuro.png](stream-meta-scuro.png), [stream-fine-chiaro.png](stream-fine-chiaro.png), [stream-fine-scuro.png](stream-fine-scuro.png).

## Scelte per Markdown e KaTeX in streaming (`web/src/core/markdown/Markdown.tsx`)
- `<Markdown>` viene renderizzato per ogni parte `text` già durante lo streaming (memoizzato con `React.memo`).
- `splitUnclosedDisplayMath(source)` isola un eventuale blocco `$$…` aperto e non ancora chiuso (ignorando `$$` dentro code fence, inline code e `\$` escapati) e lo renderizza come testo grezzo invece di passarlo a `remark-math` (che altrimenti emetterebbe `<span class="katex-error">` durante la digitazione).
- `rehype-katex@7.0.1` gestisce gli errori di sintassi senza lanciare eccezioni (`Options` omette `throwOnError` perché il plugin cattura `ParseError` e ripiega su `throwOnError: false`).

## Verifica
- `bun run typecheck`: exit 0 · `bun test`: 153 pass, 0 fail · `bun run build:web`: ok.

REPORT: stream — Eventi thinking_*, accumulo ordinato StreamPart, persistenza retrocompatibile {parts}, Markdown/KaTeX live con guardia $$ e attesa >1,5s verificati (153/153 test, Playwright + curl -N).
