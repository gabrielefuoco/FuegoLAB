import { createContext, useContext } from "react";

interface BooksDetailContextValue {
  openBookById: (bookId: string) => void;
}

export const BooksDetailContext =
  createContext<BooksDetailContextValue | null>(null);

export function useBookDetailOpener(): BooksDetailContextValue | null {
  return useContext(BooksDetailContext);
}
