import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BookItem } from "@fuegolab/shared/books";
import {
  invalidateApp,
  invalidateDomain,
  useCurrentUserId,
  volatileQueryOptions,
} from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { AppWorkspace } from "@/core/layout/AppWorkspace";
import type { WorkspacePanelState } from "@/core/layout";
import { booksLibraryKey, fetchBooksLibrary } from "./booksApi";
import { BooksDetailContext } from "./booksContext";
import type { BookViewPatchRequest } from "./bookUtils";
import { BookDetailSheet } from "./components/BookDetailSheet";
import { LibraryView } from "./components/LibraryView";
import { bookHitlRenderers } from "./hitl/bookHitlRenderers";
import { booksManifest } from "./manifest";

export default function BooksApp() {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const libraryKey = booksLibraryKey(userId);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [fallbackBook, setFallbackBook] = useState<BookItem | null>(null);
  const panelState = useRef<WorkspacePanelState | null>(null);

  const { data: books = [] } = useQuery<BookItem[]>({
    queryKey: libraryKey,
    queryFn: fetchBooksLibrary,
    ...volatileQueryOptions,
  });

  const selectedBook = useMemo(() => {
    if (!selectedBookId) return null;
    return (
      books.find((b) => b.id === selectedBookId) ??
      (fallbackBook?.id === selectedBookId ? fallbackBook : null)
    );
  }, [books, selectedBookId, fallbackBook]);

  /**
   * Una conferma HITL tocca **tre** famiglie (libri, artefatti, chat): non si rifà a mano
   * la sola libreria, si chiama l'invalidazione condivisa del core.
   */
  const handleActionsCommitted = useCallback(() => {
    void invalidateApp(queryClient, { userId, appId: booksManifest.id });
  }, [queryClient, userId]);

  const handleSelectBook = useCallback((book: BookItem) => {
    setFallbackBook(book);
    setSelectedBookId(book.id);
  }, []);

  const openBookById = useCallback(
    (bookId: string) => {
      setSelectedBookId(bookId);
      const cached = queryClient
        .getQueryData<BookItem[]>(libraryKey)
        ?.find((b) => b.id === bookId);
      if (cached) {
        setFallbackBook(cached);
      } else {
        void invalidateDomain(queryClient, libraryKey);
      }
    },
    [queryClient, libraryKey],
  );

  const handleBookUpdated = useCallback(
    (patch?: { id: string } & BookViewPatchRequest) => {
      if (patch) {
        queryClient.setQueryData<BookItem[]>(libraryKey, (prev) =>
          prev?.map((item) =>
            item.id === patch.id
              ? {
                  ...item,
                  ...(patch.status !== undefined ? { status: patch.status } : {}),
                  ...(patch.rating !== undefined ? { rating: patch.rating } : {}),
                  ...(patch.readAt !== undefined ? { readAt: patch.readAt } : {}),
                  ...(patch.language !== undefined ? { language: patch.language } : {}),
                  ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
                  ...(patch.flair !== undefined ? { flair: patch.flair } : {}),
                }
              : item,
          ),
        );
      }
      void invalidateDomain(queryClient, libraryKey);
    },
    [queryClient, libraryKey],
  );

  const detailContextValue = useMemo(
    () => ({ openBookById }),
    [openBookById],
  );

  return (
    <BooksDetailContext.Provider value={detailContextValue}>
      <AppWorkspace
        manifest={booksManifest}
        panelStateRef={panelState}
        hitlRenderers={bookHitlRenderers}
        onActionsCommitted={handleActionsCommitted}
        panel={{
          label: t("books.tabLibrary"),
          count: books.length,
          // La scheda libro vive nella stessa vista del pannello (con «indietro» in testa),
          // non in un foglio sopra: niente sidebar sopra sidebar.
          content: selectedBook ? (
            <BookDetailSheet
              book={selectedBook}
              onClose={() => {
                setSelectedBookId(null);
                setFallbackBook(null);
              }}
              onUpdated={handleBookUpdated}
            />
          ) : (
            <LibraryView onSelectBook={handleSelectBook} />
          ),
        }}
      />
    </BooksDetailContext.Provider>
  );
}
