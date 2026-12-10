import type { AttachmentDto } from "@personal-os/shared/apps";
export { formatBytes as formatSize } from "@personal-os/shared/attachments";


/** Carica un file sulla chat e restituisce il descrittore salvato dal server. */
export async function uploadAttachment(
  chatId: string,
  file: File,
): Promise<{ ok: true; attachment: AttachmentDto } | { ok: false; message: string }> {
  const body = new FormData();
  body.append("file", file);

  let res: Response;
  try {
    res = await fetch(`/api/chats/${chatId}/attachments`, {
      method: "POST",
      credentials: "include",
      body,
    });
  } catch {
    return { ok: false, message: "Rete non raggiungibile" };
  }

  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as
      | { error?: { message?: string } }
      | null;
    return {
      ok: false,
      message: payload?.error?.message ?? `Caricamento non riuscito (${res.status})`,
    };
  }

  const payload = (await res.json()) as { attachment: AttachmentDto };
  return { ok: true, attachment: payload.attachment };
}

/** Scarica un allegato già caricato. L'endpoint è protetto: il browser manda i cookie. */
export async function downloadAttachment(
  attachment: AttachmentDto,
): Promise<{ ok: boolean; message?: string }> {
  try {
    const res = await fetch(attachment.url, { credentials: "include" });
    if (!res.ok) {
      return { ok: false, message: `Download non riuscito (${res.status})` };
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = attachment.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    // Il revoke immediato annullerebbe il download in alcuni browser.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { ok: true };
  } catch {
    return { ok: false, message: "Rete non raggiungibile" };
  }
}
