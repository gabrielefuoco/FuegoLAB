import type { NotificationDto, NotificationLink } from "@fuegolab/shared/notifications";
import { frontendApps } from "@/apps/registry";
import { fetchChatList } from "@/core/chat/chatListApi";
import { fetchInstances } from "@/core/instances/api";

/**
 * Dal **collegamento strutturato** di una notifica al percorso del launcher (ticket 192).
 *
 * Il server non conosce gli URL del web (un plugin può cambiare `basePath`), quindi il
 * percorso si compone qui: `app`, `istanza` (`/i/<id>`), `chat` (`/i/<id>/chat/<chat>`),
 * `artefatto` (`/i/<id>/artifacts?artefatto=<id>` — la superficie Artefatti, ticket 183).
 *
 * Prima di navigare si **verifica** che il bersaglio esista ancora: una notifica vive tutto
 * il giorno anche se l'artefatto, la chat o l'istanza spariscono. Se non c'è più si
 * risponde `{ ok: false }` e la UI dice «non c'è più» invece di aprire una schermata vuota.
 */

export type ResolveTargetResult = { ok: true; to: string } | { ok: false };

function basePathFor(appId: string): string | null {
  const app = frontendApps.find((candidate) => candidate.id === appId);
  if (!app) return null;
  return app.basePath.replace(/\/+$/, "") || "/";
}

/** Il percorso, senza controlli: `null` se l'app non è nel registro del web. */
export function notificationPath(
  notification: Pick<NotificationDto, "instanceId" | "link">,
): string | null {
  const link: NotificationLink = notification.link;
  const base = basePathFor(link.appId);
  if (!base) return null;
  const prefix = `${base === "/" ? "" : base}/i/${encodeURIComponent(notification.instanceId)}`;
  switch (link.kind) {
    case "app":
      return base;
    case "instance":
      return prefix;
    case "chat":
      return `${prefix}/chat/${encodeURIComponent(link.chatId)}`;
    case "artifact":
      return `${prefix}/artifacts?artefatto=${encodeURIComponent(link.artifactId)}`;
  }
}

/**
 * Il bersaglio esiste ancora? Le letture sono le stesse che usa il resto del web (istanze,
 * elenco chat, artefatto): nessuna rotta nuova. Se il controllo di rete fallisce per un
 * motivo diverso dal `404`, si lascia navigare — meglio una schermata che si arrangia che
 * un falso «non c'è più» su una rete ballerina.
 */
export async function resolveNotificationTarget(
  notification: Pick<NotificationDto, "instanceId" | "link">,
): Promise<ResolveTargetResult> {
  const link = notification.link;
  const to = notificationPath(notification);
  if (!to) return { ok: false };
  if (link.kind === "app") return { ok: true, to };

  // Ogni notifica sta su un'istanza: se non ne sei più membro (o è stata eliminata) il
  // bersaglio non c'è più, qualunque sia il tipo di collegamento.
  try {
    const instances = await fetchInstances(link.appId);
    if (!instances.some((instance) => instance.id === notification.instanceId)) {
      return { ok: false };
    }
  } catch {
    // rete/401: si prova comunque a navigare
  }

  if (link.kind === "chat") {
    try {
      const chats = await fetchChatList(link.appId);
      if (!chats.some((chat) => chat.id === link.chatId)) return { ok: false };
    } catch {
      // come sopra
    }
  }

  if (link.kind === "artifact") {
    try {
      const res = await fetch(`/api/artifacts/${encodeURIComponent(link.artifactId)}`, {
        credentials: "include",
      });
      if (res.status === 404) return { ok: false };
    } catch {
      // come sopra
    }
  }

  return { ok: true, to };
}
