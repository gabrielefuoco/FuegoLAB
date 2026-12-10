import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, MessageSquare } from "lucide-react";
import type { BookItem } from "@personal-os/shared/books";
import { ChatWorkspace } from "@/core/chat/ChatWorkspace";
import type { ChatWorkspaceProps } from "@/core/chat/types";
import { t } from "@/core/i18n/strings.it";
import { BottomTab, cn } from "@/core/ui";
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
  const [mobileTab, setMobileTab] = useState<"chat" | "library">("chat");
  const [chatDraft, setChatDraft] =
    useState<ChatWorkspaceProps["pendingDraft"]>();
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [fallbackBook, setFallbackBook] = useState<BookItem | null>(null);

  const { data: books = [] } = useQuery<BookItem[]>({
    queryKey: BOOKS_LIBRARY_QUERY_KEY,
    queryFn: fetchBooksLibrary,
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
    setMobileTab("chat");
  }, []);

  const detailContextValue = useMemo(
    () => ({ openBookById }),
    [openBookById],
  );

  return (
    <BooksDetailContext.Provider value={detailContextValue}>
      <div className="flex h-[100dvh] flex-col overflow-hidden bg-canvas text-primary">
        {/* Desktop: Split View 45% Chat / 55% Libreria | Mobile: Tab singola attiva */}
        <div className="flex min-h-0 flex-1">
          <section
            className={cn(
              "min-h-0 flex-1 lg:flex-[0.45] lg:border-r lg:border-subtle",
              mobileTab !== "chat" && "hidden lg:flex lg:flex-col",
            )}
          >
            <ChatWorkspace
              appId={booksManifest.id}
              agents={booksManifest.agents}
              hitlRenderers={bookHitlRenderers}
              pendingDraft={chatDraft}
              onActionsCommitted={handleActionsCommitted}
              showLauncherButton
            />
          </section>

          <section
            className={cn(
              "min-h-0 flex-1 lg:flex-[0.55]",
              mobileTab !== "library" && "hidden lg:flex lg:flex-col",
            )}
          >
            <LibraryView onSelectBook={handleSelectBook} />
          </section>
        </div>

        {/* Bottom bar solo mobile */}
        <nav className="flex shrink-0 border-t border-subtle bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
          <BottomTab
            active={mobileTab === "chat"}
            onClick={() => setMobileTab("chat")}
            label={t("books.tabChat")}
            icon={<MessageSquare className="h-4 w-4" />}
          />
          <BottomTab
            active={mobileTab === "library"}
            onClick={() => setMobileTab("library")}
            label={t("books.tabLibrary")}
            icon={<BookOpen className="h-4 w-4" />}
          />
        </nav>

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
      </div>
    </BooksDetailContext.Provider>
  );
}
