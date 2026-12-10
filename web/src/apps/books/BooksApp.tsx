import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Maximize2, MessageSquare, Minimize2, X } from "lucide-react";
import type { BookItem } from "@personal-os/shared/books";
import { ChatWorkspace } from "@/core/chat/ChatWorkspace";
import type { ChatHeaderControls, ChatWorkspaceProps } from "@/core/chat/types";
import { t } from "@/core/i18n/strings.it";
import { AppHeader, useWorkspacePanel, WorkspaceShell } from "@/core/layout";
import { BottomTab } from "@/core/ui";
import { BooksDetailContext } from "./booksContext";
import { buildSimilarBooksPrompt } from "./bookUtils";
import { BookDetailSheet } from "./components/BookDetailSheet";
import {
  BOOKS_LIBRARY_QUERY_KEY,
  fetchBooksLibrary,
  LibraryView,
} from "./components/LibraryView";
import { bookHitlRenderers } from "./hitl/bookHitlRenderers";
import { booksManifest } from "./manifest";

export default function BooksApp() {
  const queryClient = useQueryClient();
  const [chatDraft, setChatDraft] =
    useState<ChatWorkspaceProps["pendingDraft"]>();
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [fallbackBook, setFallbackBook] = useState<BookItem | null>(null);
  const chatControls = useRef<ChatHeaderControls | null>(null);

  const { data: books = [] } = useQuery<BookItem[]>({
    queryKey: BOOKS_LIBRARY_QUERY_KEY,
    queryFn: fetchBooksLibrary,
  });

  const panel = useWorkspacePanel({
    appId: booksManifest.id,
    layout: booksManifest.workspaceLayout ?? "focus",
    hasSecondary: true,
    secondaryLabel: t("books.tabLibrary"),
    secondaryCount: books.length,
  });

  const selectedBook = useMemo(() => {
    if (!selectedBookId) return null;
    return (
      books.find((b) => b.id === selectedBookId) ??
      (fallbackBook?.id === selectedBookId ? fallbackBook : null)
    );
  }, [books, selectedBookId, fallbackBook]);

  const handleActionsCommitted = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: BOOKS_LIBRARY_QUERY_KEY });
    // Dopo una conferma la libreria è cambiata: se è chiusa, segnalarlo aprendola è
    // utile ma invadente. Qui la apriamo solo se il pannello è già aperto (aggiornamento
    // in place); l'utente decide quando aprirla.
  }, [queryClient]);

  const handleSelectBook = useCallback((book: BookItem) => {
    setFallbackBook(book);
    setSelectedBookId(book.id);
  }, []);

  const openBookById = useCallback(
    (bookId: string) => {
      setSelectedBookId(bookId);
      const cached = queryClient
        .getQueryData<BookItem[]>(BOOKS_LIBRARY_QUERY_KEY)
        ?.find((b) => b.id === bookId);
      if (cached) {
        setFallbackBook(cached);
      } else {
        void queryClient.invalidateQueries({
          queryKey: BOOKS_LIBRARY_QUERY_KEY,
        });
      }
    },
    [queryClient],
  );

  const handleAskSimilar = useCallback((book: BookItem) => {
    setChatDraft({
      text: buildSimilarBooksPrompt(book),
      forceNewChat: true,
      nonce: Date.now(),
    });
    panel.close();
  }, [panel]);

  const detailContextValue = useMemo(
    () => ({ openBookById }),
    [openBookById],
  );

  const agentName = booksManifest.agents[0]?.name;

  return (
    <BooksDetailContext.Provider value={detailContextValue}>
      <div className="flex h-[100dvh] flex-col overflow-hidden bg-[var(--bg-canvas)]">
        <AppHeader
          title={t("books.appName")}
          subtitle={t("books.appTagline")}
          agentBadge={agentName}
          panel={panel.headerPanel}
          onHistory={() => chatControls.current?.openHistory()}
          onNewChat={() => chatControls.current?.newChat()}
        />
        <WorkspaceShell
          panel={panel}
          primary={
            <div className="min-h-0 flex-1">
              <ChatWorkspace
                appId={booksManifest.id}
                agents={booksManifest.agents}
                hitlRenderers={bookHitlRenderers}
                pendingDraft={chatDraft}
                onActionsCommitted={handleActionsCommitted}
                headerless
                controlsRef={chatControls}
              />
            </div>
          }
        secondary={
          <div className="flex h-full min-h-0 flex-col">
            <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-4">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="truncate text-lg font-light leading-none tracking-tight text-[var(--text-primary)]">
                  {t("books.tabLibrary")}
                </h2>
                <span className="shrink-0 rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">
                  {books.length}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={panel.toggleFullscreen}
                  aria-pressed={panel.fullscreen}
                  title={panel.fullscreen ? "Riduci (F)" : "Tutto schermo (F)"}
                  aria-label={panel.fullscreen ? "Riduci la libreria" : "Espandi la libreria a tutto schermo"}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                >
                  {panel.fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                </button>
              <button
                type="button"
                onClick={panel.close}
                aria-label={t("common.close")}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
              </div>
            </div>
            <div className="min-h-0 flex-1">
              <LibraryView onSelectBook={handleSelectBook} />
            </div>
          </div>
        }
        mobileTabBar={
          <nav className="relative z-10 flex shrink-0 bg-[var(--bg-surface)] px-2 pt-0.5 pb-[env(safe-area-inset-bottom)] shadow-[var(--ui-bottom-shadow)] md:hidden">
            <BottomTab
              active={!panel.open}
              onClick={() => panel.close()}
              label={t("books.tabChat")}
              icon={<MessageSquare className="h-4 w-4" />}
            />
            <BottomTab
              active={panel.open}
              onClick={() => (panel.open ? panel.close() : panel.toggle())}
              label={t("books.tabLibrary")}
              icon={<BookOpen className="h-4 w-4" />}
            />
          </nav>
        }
        />
      </div>

      <BookDetailSheet
        book={selectedBook}
        onClose={() => {
          setSelectedBookId(null);
          setFallbackBook(null);
        }}
        onUpdated={() => {
          void queryClient.invalidateQueries({
            queryKey: BOOKS_LIBRARY_QUERY_KEY,
          });
        }}
        onAskSimilar={handleAskSimilar}
      />
    </BooksDetailContext.Provider>
  );
}
