import { useQuery } from "@tanstack/react-query";
import type { BookItem } from "@fuegolab/shared/books";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { booksLibraryKey, fetchBooksLibrary } from "./booksApi";
import { computeLibraryCounts } from "./bookUtils";

/**
 * Riga di stato viva di Libri per la Home (D11, D15).
 * Condivide la chiave di cache `booksKeys.library(userId)` con la Libreria:
 * restituisce «N letti · M da leggere», oppure `null` in caricamento, errore o libreria vuota.
 */
export function useLibraryStatus(): string | null {
  const userId = useCurrentUserId();
  const { data, isLoading, isError } = useQuery<BookItem[]>({
    queryKey: booksLibraryKey(userId),
    queryFn: fetchBooksLibrary,
    ...volatileQueryOptions,
  });

  // Mai lanciare da uno status: la Home rende questo hook per ogni app, anche con dati
  // inattesi (es. un mock che risponde {} invece di un array).
  if (isLoading || isError || !Array.isArray(data)) return null;
  const { read, toRead } = computeLibraryCounts(data);
  if (read === 0 && toRead === 0) return null;
  return t("books.countsSummary", { read, toRead });
}
