import { eq } from "drizzle-orm";
import type { ChatDb } from "./messagesRepo";
import { instanceMembers, user as userTable } from "../db/schema";
import { notify } from "../notifications/notify";

/**
 * Le **`@menzioni`** nelle chat dell'istanza (ticket 173).
 *
 * ## Lo username
 *
 * Non esiste una colonna `username` sul profilo, quindi lo username è **derivato** da un
 * dato che non cambia mai: la parte locale dell'email (`gabri@example.com` → `gabri`),
 * normalizzata in uno slug stabile — minuscole, niente accenti, solo `[a-z0-9._-]`,
 * senza punteggiatura in testa. Se la parte locale non lascia niente si ripiega sullo
 * slug del nome; se anche quello è vuoto, `utente`. È una funzione pura di
 * `{name, email}`: due chiamate, in due processi, danno lo stesso username.
 *
 * Perché non il nome: due omonimi collidono nella stessa istanza e cambiano nome quando
 * vogliono. L'email invece è unica per definizione, e la parte locale è quella che le
 * persone già usano per riconoscersi.
 *
 * **Collisioni fra domini diversi** (stessa parte locale, due email): la menzione vale
 * per **tutti** i membri dell'istanza che hanno quello username — si notificano tutti,
 * nessuno si perde la notifica. Documentato qui perché è una scelta, non una svista.
 *
 * ## Come si rende
 *
 * Il testo del messaggio **non viene riscritto**: la menzione resta `@username` così com'è
 * stata scritta (case-insensitive nel riconoscimento, il testo salvato è quello digitato).
 * La UI evidenzia i token `@…` nella bolla. Il messaggio che contiene una menzione è un
 * messaggio normale: **sì**, sveglia l'agente.
 */

/** Lo slug stabile di un utente: parte locale dell'email, normalizzata. */
export function usernameOf(person: { name: string; email: string }): string {
  const local = (person.email.split("@")[0] ?? "").trim();
  return slugify(local) || slugify(person.name) || "utente";
}

function slugify(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "")
    .replace(/^[._-]+/, "");
}

/**
 * Gli username citati in un testo: `@token` dove `token` comincia con una lettera o una
 * cifra e prosegue con `[a-z0-9._-]`. La punteggiatura finale (`@gabri.`, `@gabri,`) non
 * fa parte del token. Il match è case-insensitive; il risultato è deduplicato.
 */
export function extractMentionUsernames(text: string): string[] {
  const re = /(?:^|[^a-zA-Z0-9_])@([a-zA-Z0-9][a-zA-Z0-9._-]*)/g;
  const found = new Set<string>();
  for (const match of text.matchAll(re)) {
    const token = (match[1] ?? "").toLowerCase().replace(/[._-]+$/, "");
    if (token) found.add(token);
  }
  return [...found];
}

export interface MentionChat {
  id: string;
  appId: string;
  title: string;
  instanceId: string | null;
}

/**
 * Manda una **notifica** (`type: "mention"`) a ogni membro dell'istanza taggato nel
 * messaggio. Restituisce quante notifiche sono state scritte.
 *
 * Niente da fare per le chat storiche senza istanza (una notifica senza istanza non
 * esiste: `notify()` la rifiuta) e per chi si taglia da solo. Non scrive niente per un
 * membro che ha spento le notifiche di tipo `mention`: lo decide `notify()`.
 */
export function notifyMentions(
  db: ChatDb,
  params: {
    chat: MentionChat;
    author: { id: string; name: string };
    text: string;
  },
): number {
  const { chat, author, text } = params;
  const instanceId = chat.instanceId;
  if (!instanceId) return 0;
  const wanted = new Set(extractMentionUsernames(text));
  if (wanted.size === 0) return 0;

  const members = db
    .select({ id: userTable.id, name: userTable.name, email: userTable.email })
    .from(instanceMembers)
    .innerJoin(userTable, eq(userTable.id, instanceMembers.userId))
    .where(eq(instanceMembers.instanceId, instanceId))
    .all();

  let written = 0;
  for (const member of members) {
    if (member.id === author.id) continue;
    if (!wanted.has(usernameOf(member))) continue;
    const notification = notify(db, {
      instanceId,
      recipientId: member.id,
      type: "mention",
      title: `${author.name} ti ha menzionato in «${chat.title}»`,
      link: { kind: "chat", appId: chat.appId, chatId: chat.id },
      actorId: author.id,
    });
    if (notification) written += 1;
  }
  return written;
}
