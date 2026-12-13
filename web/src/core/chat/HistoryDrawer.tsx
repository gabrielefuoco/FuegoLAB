import { useMemo, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import type { AgentMeta, ChatSummary } from "@fuegolab/shared/apps";
import { t } from "@/core/i18n/strings.it";
import { cn, IconButton, SegmentedControl, useFocusTrap } from "@/core/ui";
import { formatContextTokens } from "./chatState";

export interface HistoryDrawerProps {
  open: boolean;
  /**
   * Scheda corrente. Controllata: la cornice apre la cronologia **direttamente sulle
   * archiviate** dalla voce in fondo alla sidebar, e una sheet che riparte sempre da «Attive»
   * sarebbe una seconda navigazione per niente.
   */
  tab?: "active" | "archived";
  onTabChange?: (tab: "active" | "archived") => void;
  onClose: () => void;
  chats: ChatSummary[];
  activeChatId: string | null;
  agents: AgentMeta[];
  onSelectChat: (chatId: string) => void;
  onNewChat: () => void;
  onRenameChat: (chatId: string, title: string) => Promise<void>;
  onToggleArchive: (chatId: string, archived: boolean) => Promise<void>;
  onDeleteChat: (chatId: string) => Promise<void>;
}

export function HistoryDrawer({
  open,
  tab: tabControllata,
  onTabChange,
  onClose,
  chats,
  activeChatId,
  agents,
  onSelectChat,
  onNewChat,
  onRenameChat,
  onToggleArchive,
  onDeleteChat,
}: HistoryDrawerProps) {
  const [tabInterna, setTabInterna] = useState<"active" | "archived">("active");
  const tab = tabControllata ?? tabInterna;
  const setTab = (next: "active" | "archived") => {
    setTabInterna(next);
    onTabChange?.(next);
  };
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyChatId, setBusyChatId] = useState<string | null>(null);

  /**
   * Il drawer è un overlay con `aria-modal`: senza trap il `Tab` usciva nella chat dietro, che
   * per la tastiera restava raggiungibile mentre lo schermo la copriva. La logica è la stessa
   * della sheet, quindi sta in un hook solo (`core/ui/useFocusTrap`).
   */
  const pannelloRef = useFocusTrap<HTMLElement>(open, onClose);

  const activeChats = useMemo(
    () => chats.filter((c) => !c.archived),
    [chats],
  );
  const archivedChats = useMemo(
    () => chats.filter((c) => c.archived),
    [chats],
  );

  const visibleChats = tab === "active" ? activeChats : archivedChats;

  if (!open) return null;

  const startRename = (chat: ChatSummary) => {
    setConfirmDeleteId(null);
    setEditingId(chat.id);
    setEditingTitle(chat.title);
  };

  const commitRename = async (chatId: string) => {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    setBusyChatId(chatId);
    try {
      await onRenameChat(chatId, trimmed);
      setEditingId(null);
    } catch {
      // `onRenameChat` solleva quando la PATCH non riesce: il toast lo ha già mostrato lui. Qui
      // si resta in modifica (così si può riprovare) e **non** si lascia andare l'eccezione, che
      // altrimenti finiva come promessa rifiutata non gestita.
    } finally {
      setBusyChatId(null);
    }
  };

  const handleArchiveToggle = async (chat: ChatSummary) => {
    setConfirmDeleteId(null);
    setBusyChatId(chat.id);
    try {
      await onToggleArchive(chat.id, !chat.archived);
    } catch {
      // Il toast lo mostra il chiamante; qui si evita solo la promessa rifiutata.
    } finally {
      setBusyChatId(null);
    }
  };

  const handleDelete = async (chatId: string) => {
    setBusyChatId(chatId);
    try {
      await onDeleteChat(chatId);
      setConfirmDeleteId(null);
    } catch {
      // Come sopra: l'errore è già raccontato dal toast del chiamante.
    } finally {
      setBusyChatId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex bg-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t("chat.historyDialogAria")}
    >
      <aside
        ref={pannelloRef}
        tabIndex={-1}
        aria-label={t("chat.historyDialogAria")}
        className="flex h-full w-80 max-w-[85vw] flex-col rounded-r-panel bg-surface shadow-[var(--panel-shadow)] ring-1 ring-[var(--panel-ring)] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative z-10 shrink-0 space-y-3 bg-surface px-4 pb-3 pt-4 shadow-[var(--ui-bar-shadow)]">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-display font-light leading-none tracking-tight text-primary">
              {t("chat.historyTitle")}
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onNewChat}
                className="rounded-full bg-accent-soft px-3 py-1 text-meta font-medium text-accent transition-colors hover:bg-accent hover:text-accent-fg"
              >
                {t("chat.historyNew")}
              </button>
              <IconButton
                size="sm"
                variant="surface"
                onClick={onClose}
                aria-label={t("chat.historyCloseAria")}
              >
                <X className="h-4 w-4" />
              </IconButton>
            </div>
          </div>

          <SegmentedControl
            size="sm"
            fullWidth
            value={tab}
            onChange={(next) => {
              setTab(next);
              setEditingId(null);
              setConfirmDeleteId(null);
            }}
            options={[
              {
                value: "active",
                label: t("chat.tabActive"),
                count: activeChats.length,
              },
              {
                value: "archived",
                label: t("chat.tabArchived"),
                count: archivedChats.length,
              },
            ]}
          />
        </div>

        <div className="scroll-slim flex-1 divide-y divide-subtle overflow-y-auto">
          {visibleChats.length === 0 ? (
            <div className="px-4 py-8 text-center text-meta text-muted">
              {tab === "active"
                ? t("chat.noActiveChats")
                : t("chat.noArchivedChats")}
            </div>
          ) : (
            visibleChats.map((chat) => {
              const agent = agents.find((a) => a.id === chat.agentId);
              const ctxLabel = formatContextTokens(chat.lastContextTokens);
              const isEditing = editingId === chat.id;
              const isConfirmDelete = confirmDeleteId === chat.id;
              const isBusy = busyChatId === chat.id;

              return (
                <div
                  key={chat.id}
                  className={cn(
                    "px-3 py-2.5 transition-colors",
                    chat.id === activeChatId
                      ? "bg-elevated"
                      : "hover:bg-elevated/60",
                  )}
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void commitRename(chat.id);
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        autoFocus
                        maxLength={120}
                        disabled={isBusy}
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setEditingId(null);
                        }}
                        className="min-w-0 flex-1 rounded-control border border-strong bg-canvas px-2 py-1 text-meta text-primary focus:border-accent focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none"
                      />
                      <IconButton
                        type="submit"
                        size="sm"
                        variant="accent"
                        disabled={isBusy}
                        aria-label={t("chat.saveTitleAria")}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        disabled={isBusy}
                        onClick={() => setEditingId(null)}
                        aria-label={t("chat.cancelRenameAria")}
                      >
                        <X className="h-3.5 w-3.5" />
                      </IconButton>
                    </form>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectChat(chat.id);
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-2">
                          <span className="truncate text-body text-primary">
                            {chat.title}
                          </span>
                          {chat.pendingCount > 0 && (
                            <span
                              title={t("chat.pendingHitlTitle")}
                              className="h-2 w-2 shrink-0 rounded-full bg-accent"
                            />
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-micro text-muted">
                          {agents.length > 1 && agent && (
                            <span className="rounded bg-canvas px-1.5 py-0.5 text-secondary">
                              {agent.badgeLabel ?? agent.name}
                            </span>
                          )}
                          {ctxLabel && (
                            <span className="tabular-nums">{ctxLabel}</span>
                          )}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-0.5">
                        {isConfirmDelete ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDelete(chat.id)}
                              className="rounded px-2 py-1 text-micro font-medium bg-danger-soft text-danger hover:opacity-90"
                            >
                              {t("chat.deleteAction")}
                            </button>
                            <IconButton
                              size="sm"
                              variant="ghost"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                              aria-label={t("chat.cancelDeleteAria")}
                            >
                              <X className="h-3.5 w-3.5" />
                            </IconButton>
                          </>
                        ) : (
                          <>
                            <IconButton
                              size="sm"
                              variant="ghost"
                              disabled={isBusy}
                              onClick={() => startRename(chat)}
                              aria-label={t("chat.renameChatAria", {
                                title: chat.title,
                              })}
                              title={t("chat.renameAction")}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </IconButton>
                            <IconButton
                              size="sm"
                              variant="ghost"
                              disabled={isBusy}
                              onClick={() => void handleArchiveToggle(chat)}
                              aria-label={
                                chat.archived
                                  ? t("chat.restoreChatAria", {
                                      title: chat.title,
                                    })
                                  : t("chat.archiveChatAria", {
                                      title: chat.title,
                                    })
                              }
                              title={
                                chat.archived
                                  ? t("chat.restoreAction")
                                  : t("chat.archiveAction")
                              }
                            >
                              {chat.archived ? (
                                <ArchiveRestore className="h-3.5 w-3.5" />
                              ) : (
                                <Archive className="h-3.5 w-3.5" />
                              )}
                            </IconButton>
                            <IconButton
                              size="sm"
                              variant="ghost"
                              disabled={isBusy}
                              onClick={() => {
                                setEditingId(null);
                                setConfirmDeleteId(chat.id);
                              }}
                              aria-label={t("chat.deleteChatAria", {
                                title: chat.title,
                              })}
                              title={t("chat.deleteAction")}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-muted hover:text-danger" />
                            </IconButton>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
