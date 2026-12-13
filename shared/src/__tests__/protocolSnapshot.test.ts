import { describe, expect, test } from "bun:test";
import { protocolSnapshot, protocolVersionViolations } from "../contract";
import { PROTOCOL_VERSION } from "../version";

/**
 * La regola del ticket 157 resa **esecutiva**, non un proposito.
 *
 * Lo snapshot qui sotto è il contratto che i client già installati (la PWA sul telefono, la
 * CLI `fuego` distribuita) stanno leggendo in questo momento. Togliere o rinominare un
 * evento o un campo lo fa fallire — ed è quello che deve succedere: il client vecchio non
 * riceverebbe più il campo che legge, e nessuno se ne accorgerebbe fino all'errore in
 * faccia all'utente.
 *
 * La via d'uscita corretta è sempre la stessa: **aggiungi** (un campo opzionale, un evento
 * nuovo, una rotta nuova) e lascia stare ciò che c'è. Se devi proprio cambiare forma, apri
 * `-v(N+1)` e alza `PROTOCOL_VERSION`.
 */

const GOLDEN = `protocol=1
attachment_delivered since=1 fields=attachment,turnId
compaction_end since=1 fields=aborted,errorMessage,reason,tokensAfter,tokensBefore,willRetry
compaction_start since=1 fields=reason
delivery_updated since=1 fields=chatId,clientMessageId,createdAt,errorCode,holdReason,id,position,status,text,turnId,updatedAt
error since=1 fields=code,message
hitl_proposed since=1 fields=action
queue_changed since=1 fields=chatId,items,paused,waiting
steer_queued since=1 fields=clientMessageId,seq,status,turnId,userMessageId
text_delta since=1 fields=delta
thinking_delta since=1 fields=delta
thinking_end since=1 fields=content
thinking_start since=1 fields=
tool_end since=1 fields=ok,summary,toolCallId,toolName
tool_start since=1 fields=label,toolCallId,toolName
turn_end since=1 fields=aborted,assistantMessageId,chatTitle,contextTokens,seq,turnId
turn_start since=1 fields=attachments,turnId,userMessageId
dto ChatQueueItemDto fields=chatId,clientMessageId,createdAt,errorCode,holdReason,id,position,status,text,turnId,updatedAt
dto ChatQueueSnapshot fields=chatId,items,paused,waiting`;

function current(): string {
  const snapshot = protocolSnapshot();
  const lines: string[] = [`protocol=${snapshot.protocolVersion}`];
  for (const event of snapshot.events) {
    lines.push(`${event.name} since=${event.since} fields=${event.fields.join(",")}`);
  }
  for (const [name, fields] of Object.entries(snapshot.dtos)) {
    lines.push(`dto ${name} fields=${fields.join(",")}`);
  }
  return lines.join("\n");
}

/** Le righe che non combaciano, con `-` = prima e `+` = adesso: leggibili in un diff. */
function diffLines(before: string, after: string): string[] {
  const beforeLines = before.split("\n");
  const afterLines = after.split("\n");
  const out: string[] = [];
  const max = Math.max(beforeLines.length, afterLines.length);
  for (let i = 0; i < max; i += 1) {
    const a = beforeLines[i];
    const b = afterLines[i];
    if (a === b) continue;
    if (a !== undefined) out.push(`  - ${a}`);
    if (b !== undefined) out.push(`  + ${b}`);
  }
  return out;
}

const FAILURE_MESSAGE = (before: string, after: string): string =>
  [
    "Il contratto con i client già installati è cambiato — questo rompe un client.",
    "",
    ...diffLines(before, after),
    "",
    "Cosa fare: aggiungi un campo nuovo o una rotta nuova, e aggiorna PROTOCOL_VERSION",
    "(shared/src/version.ts) con una riga nella tabella «versione → cosa aggiunge».",
    "Togliere o rinominare un evento o un campo NON è una modifica additiva: se serve,",
    "apri una -v(N+1) e lascia in vita la vecchia forma finché la PWA installata la usa.",
    "(docs/spec/10-contratti.md)",
    "",
    "Se l'aggiunta è voluta e additiva, aggiorna GOLDEN in questo file.",
  ].join("\n");

describe("protocollo: lo snapshot del contratto è la difesa", () => {
  test("eventi SSE, versioni e campi dei DTO non cambiano per caso", () => {
    const actual = current();
    if (actual !== GOLDEN) {
      throw new Error(FAILURE_MESSAGE(GOLDEN, actual));
    }
    expect(actual).toBe(GOLDEN);
  });

  test("la tabella «versione → cosa aggiunge» e gli eventi sono coerenti", () => {
    expect(protocolVersionViolations()).toEqual([]);
    const snapshot = protocolSnapshot();
    // La tabella ha una riga per ogni versione fino a quella corrente: un buco vuol dire
    // che una feature ha alzato il numero senza scrivere cosa ha aggiunto.
    expect(snapshot.protocolVersion).toBe(PROTOCOL_VERSION);
    const versions = new Set(snapshot.events.map((event) => event.since));
    for (const version of versions) {
      expect(version).toBeGreaterThanOrEqual(1);
      expect(version).toBeLessThanOrEqual(PROTOCOL_VERSION);
    }
  });

  test("ogni evento ha una versione dichiarata e un posto nello snapshot", () => {
    const snapshot = protocolSnapshot();
    expect(snapshot.events).toHaveLength(16);
    expect(snapshot.events.map((event) => event.name)).toContain("queue_changed");
    expect(snapshot.events.map((event) => event.name)).toContain("turn_end");
  });
});
