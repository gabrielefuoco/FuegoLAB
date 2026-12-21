import { useQuery } from "@tanstack/react-query";
import { MessageSquare } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { frontendApps } from "@/apps/registry";
import { fetchRecentChats, type RecentChatSummary } from "@/core/chat/chatListApi";
import {
  ANON_USER,
  chatKeys,
  useCurrentUserId,
  volatileQueryOptions,
} from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import type { FrontendAppManifest } from "@/core/registry/types";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import { appAgentLabel } from "./inboxLabels";

const COLLAPSED_LIMIT = 4;
const EXPANDED_LIMIT = 10;

export function recentChatPath(
  chat: Pick<RecentChatSummary, "id" | "appId" | "instanceId">,
  apps: readonly Pick<FrontendAppManifest, "id" | "basePath">[] = frontendApps,
): string {
  const base =
    apps.find((app) => app.id === chat.appId)?.basePath.replace(/\/+$/, "") ??
    `/${chat.appId}`;
  if (chat.instanceId) {
    return `${base}/i/${encodeURIComponent(chat.instanceId)}/chat/${encodeURIComponent(chat.id)}`;
  }
  return `${base}/chat/${encodeURIComponent(chat.id)}`;
}

function formatRecentTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString("it-IT", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return t("home.yesterday");
  return date.toLocaleDateString("it-IT", {
    day: "2-digit",
    month: "short",
  });
}

/**
 * D11 / T10: sezione «Chat recenti».
 * Legge `GET /api/chats/recent?limit=10`; mostra 4 righe piatte hairline di default e
 * espande **in linea** fino a 10 con «Tutte»/«Meno».
 */
export function RecentChats() {
  const navigate = useNavigate();
  const userId = useCurrentUserId();
  const [expanded, setExpanded] = useState(false);

  const query = useQuery<RecentChatSummary[]>({
    queryKey: chatKeys.recent(userId),
    queryFn: () => fetchRecentChats(EXPANDED_LIMIT),
    ...volatileQueryOptions,
    enabled: userId !== ANON_USER,
  });

  const allChats = query.data ?? [];
  const visibleChats = expanded
    ? allChats.slice(0, EXPANDED_LIMIT)
    : allChats.slice(0, COLLAPSED_LIMIT);
  const canExpand = allChats.length > COLLAPSED_LIMIT;

  return (
    <section aria-label={t("home.recentChatsTitle")}>
      <div className="mb-1 flex min-h-11 items-center justify-between gap-3">
        <h2 className="text-data uppercase tracking-wider text-muted">
          {t("home.recentChatsTitle")}
        </h2>
        {canExpand ? (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex min-h-11 cursor-pointer items-center rounded-control px-2 text-meta font-medium text-accent-ink transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-accent-soft"
          >
            {expanded ? t("home.showLess") : t("home.showAll")}
          </button>
        ) : null}
      </div>

      {query.isLoading ? (
        <div className="divide-y divide-subtle border-t border-subtle">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 py-3">
              <Skeleton className="h-4 w-4 rounded-control" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </div>
          ))}
        </div>
      ) : query.isError ? (
        <div className="flex items-center justify-between gap-3 border-t border-subtle py-4 text-meta text-secondary">
          <span>{t("home.recentChatsError")}</span>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="inline-flex min-h-11 cursor-pointer items-center rounded-control px-2.5 text-meta font-medium text-accent-ink hover:bg-accent-soft"
          >
            {t("home.recentChatsRetry")}
          </button>
        </div>
      ) : allChats.length === 0 ? (
        <p className="border-t border-subtle py-4 text-meta text-secondary">
          {t("home.recentChatsEmpty")}
        </p>
      ) : (
        <ul className="border-t border-subtle">
          {visibleChats.map((chat) => {
            const app = frontendApps.find((candidate) => candidate.id === chat.appId);
            const AppIcon = app?.icon ?? MessageSquare;
            const title = chat.title.trim() || t("home.untitledChat");
            const metaLine = appAgentLabel(chat.appId, chat.agentId);
            const hasPending = chat.pendingCount > 0;
            return (
              <li key={chat.id} className="border-b border-subtle">
                <button
                  type="button"
                  onClick={() => navigate(recentChatPath(chat))}
                  className="flex min-h-11 w-full cursor-pointer items-start gap-3 py-3 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/60"
                >
                  <span
                    className="mt-1 inline-flex shrink-0 items-center justify-center text-secondary"
                    aria-hidden="true"
                  >
                    <AppIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        {hasPending ? (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                            aria-label={t("home.pendingDotAria")}
                          />
                        ) : null}
                        <span className="truncate text-body font-medium text-primary">
                          {title}
                        </span>
                      </span>
                      <span className="shrink-0 text-data tabular-nums text-muted">
                        {formatRecentTime(chat.updatedAt)}
                      </span>
                    </div>
                    <div className="truncate text-meta text-secondary">
                      {metaLine}
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
