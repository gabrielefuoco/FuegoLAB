import { booksKeys } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import type { BookItem } from "@fuegolab/shared/books";

/**
 * La libreria: fetch e chiave, in un posto solo.
 *
 * La chiave è quella condivisa del core (`booksKeys.library(userId)`), non una costante
 * locale: `["books", "library"]` non dice di chi sono i libri, e due account sullo stesso
 * browser si sarebbero visti la libreria. La chiave per utente è anche ciò che permette a
 * `invalidateApp` di rileggere la libreria dopo una conferma HITL senza sapere niente di
 * questo plugin.
 */
export function booksLibraryKey(userId: string): readonly unknown[] {
  return booksKeys.library(userId);
}

export async function fetchBooksLibrary(): Promise<BookItem[]> {
  const res = await fetch("/api/books", { credentials: "include" });
  if (!res.ok) {
    throw new Error(t("books.loadLibraryError", { status: res.status }));
  }
  return res.json();
}
