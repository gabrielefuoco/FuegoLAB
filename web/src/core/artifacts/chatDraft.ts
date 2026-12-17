import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { t } from "@/core/i18n/strings.it";

/**
 * La bozza che «Modifica in chat» lascia nel composer.
 *
 * Perché un canale suo e non una prop: la pagina File e la chat sono due fratelli dentro
 * `AppWorkspace`, e la chat non si smonta mai. Chi apre la chat da File deve solo
 * consegnarle un testo da mettere nel campo — senza inviarlo — e questa è l'unica cosa
 * che i due lati devono condividere. La chat lo consuma una volta sola e lo cancella, così
 * tornare indietro non riapre una bozza già usata.
 */
export interface ArtifactChatDraft {
  text: string;
  nonce: number;
  forceNewChat?: boolean;
}

let pending: ArtifactChatDraft | null = null;
let seq = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export function artifactChatPrompt(
  artifact: Pick<ArtifactDto, "id" | "title" | "path">,
): string {
  return t("artifacts.editInChatPrompt", {
    title: artifact.title,
    id: artifact.id,
    path: artifact.path,
  });
}

export function requestArtifactDraft(text: string, forceNewChat = false): number {
  seq += 1;
  pending = {
    text,
    nonce: seq,
    ...(forceNewChat ? { forceNewChat: true } : {}),
  };
  notify();
  return pending.nonce;
}

export function clearArtifactDraft(nonce?: number): void {
  if (!pending) return;
  if (nonce !== undefined && pending.nonce !== nonce) return;
  pending = null;
  notify();
}

export function getArtifactDraft(): ArtifactChatDraft | null {
  return pending;
}

export function subscribeArtifactDraft(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
