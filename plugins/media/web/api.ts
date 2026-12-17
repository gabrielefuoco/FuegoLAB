import { readErrorMessage } from "@/core/http/errorMessage";

/**
 * Client del pannello Sessione del plugin Media (ticket 197): parla solo con
 * `GET /api/media/ytm/status?instance=`. La risposta non contiene mai il valore del
 * segreto né il file materializzato: solo stato, data e comando da copiare.
 */

export type YtmSessionState = "viva" | "morta" | "assente" | "sconosciuta";

export interface YtmSessionStatus {
  state: YtmSessionState;
  live: boolean;
  updatedAt: string | null;
  checkedAt: string;
  command: string;
  message?: string;
}

export function fetchYtmStatus(instanceId: string): Promise<YtmSessionStatus> {
  const query = new URLSearchParams({ instance: instanceId });
  return fetch(`/api/media/ytm/status?${query.toString()}`, {
    credentials: "include",
  }).then(async (res) => {
    if (!res.ok) {
      throw new Error(await readErrorMessage(res, `HTTP ${res.status}`));
    }
    return (await res.json()) as YtmSessionStatus;
  });
}

export function mediaKeys(userId: string, instanceId: string) {
  return {
    ytmStatus: ["media", userId, "ytm-status", instanceId] as const,
  };
}

const dateFormatter = new Intl.DateTimeFormat("it-IT", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatSessionDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return dateFormatter.format(new Date(ms));
}
