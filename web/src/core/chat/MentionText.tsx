import type { ReactNode } from "react";

/**
 * Come si **rende** una `@menzione` nel testo (ticket 173): il messaggio resta quello
 * digitato — il server non riscrive niente — e qui i token `@username` si evidenziano in
 * accento. Un `@` dentro una parola (un'email, `nome@dominio`) non è una menzione.
 */
const MENTION_RE = /@[a-zA-Z0-9][a-zA-Z0-9._-]*/g;
const WORD_CHAR = /[a-zA-Z0-9_]/;

export function MentionText({ text }: { text: string }) {
  const nodes: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  MENTION_RE.lastIndex = 0;
  while ((match = MENTION_RE.exec(text)) !== null) {
    const start = match.index;
    // `nome@dominio` non è una menzione: il carattere prima di `@` è di parola.
    if (start > 0 && WORD_CHAR.test(text[start - 1]!)) continue;
    const token = match[0].replace(/[._-]+$/, "");
    if (token.length < 2) continue;
    if (start > last) nodes.push(text.slice(last, start));
    nodes.push(
      <span key={`m-${start}`} className="font-medium text-accent">
        {token}
      </span>,
    );
    last = start + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return <>{nodes}</>;
}
