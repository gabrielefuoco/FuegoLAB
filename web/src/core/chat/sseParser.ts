/**
 * Il parser SSE adesso vive in `@fuegolab/shared/sse-parse` (ticket 157): è protocollo,
 * non interfaccia, e i suoi test devono girare senza browser. Questo file resta come
 * punto d'ingresso del web (`@/core/chat/sseParser`) perché i chiamanti non cambino.
 */
export {
  consumeSseChunk,
  flushSseBuffer,
  type SseParseResult,
} from "@fuegolab/shared/sse-parse";
