import { describe, expect, test } from "bun:test";
import type { BookUpsertPayload } from "@fuegolab/shared/books";
import {
  applyEditionToDraft,
  collectLibraryFlairs,
  computeLibraryCounts,
  computeStars,
  filterAndSortBooks,
  formatRating,
  formatReadDate,
  getBookFlair,
  normalizeGenre,
  parseBookUpsertResult,
  resolveBookGallerySlots,
  type BookViewItem,
} from "../bookUtils";

function makeBook(overrides: Partial<BookViewItem> = {}): BookViewItem {
  return {
    id: "b-1",
    externalId: null,
    isbn13: null,
    title: "Solaris",
    authors: ["Stanislaw Lem"],
    publishedYear: 1961,
    categories: ["Fantascienza"],
    description: null,
    longDescription: null,
    pages: null,
    publisher: null,
    language: null,
    coverUrl: null,
    gallery: [],
    flair: [],
    status: "read",
    rating: 9,
    notes: null,
    readAt: "2026-12-01",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("books pure utils", () => {
  test("formatReadDate formatta ISO in mese/anno italiano e gestisce null/invalidi", () => {
    expect(formatReadDate(null)).toBe("");
    expect(formatReadDate("invalid")).toBe("invalid");
    expect(formatReadDate("2026-02-31")).toBe("2026-02-31");

    const formatted = formatReadDate("2026-12-09");
    expect(formatted.toLowerCase()).toBe("dic 2026");
  });

  test("computeStars e formatRating gestiscono la scala 0–10 a passi 0,5", () => {
    expect(computeStars(null)).toEqual({ full: 0, half: false, empty: 5 });
    expect(computeStars(0)).toEqual({ full: 0, half: false, empty: 5 });
    expect(computeStars(8.5)).toEqual({ full: 4, half: true, empty: 0 });
    expect(computeStars(10)).toEqual({ full: 5, half: false, empty: 0 });
    expect(computeStars(8)).toEqual({ full: 4, half: false, empty: 1 });
    expect(computeStars(5)).toEqual({ full: 2, half: true, empty: 2 });

    expect(formatRating(8.5)).toBe("8,5");
    expect(formatRating(10)).toBe("10");
    expect(formatRating(null)).toBe("--");
  });

  test("computeLibraryCounts conta letti e da leggere", () => {
    const books = [
      makeBook({ id: "1", status: "read" }),
      makeBook({ id: "2", status: "to_read", rating: null, readAt: null }),
      makeBook({ id: "3", status: "read" }),
    ];
    expect(computeLibraryCounts(books)).toEqual({ read: 2, toRead: 1 });
  });

  test("filterAndSortBooks filtra per stato, ricerca, fasce di voto (incluse mezze), flair e ordina", () => {
    const books: BookViewItem[] = [
      makeBook({ id: "r1", title: "Solaris", authors: ["Stanislaw Lem"], rating: 9, readAt: "2026-12-05", flair: ["Fantascienza", "Classico"] }),
      makeBook({ id: "r2", title: "La vegetariana", authors: ["Han Kang"], rating: 8.5, readAt: "2026-12-03", flair: ["Narrativa"] }),
      makeBook({ id: "r3", title: "Un libro medio", authors: ["Autore Tre"], rating: 6.5, readAt: "2026-12-02", flair: ["Narrativa"] }),
      makeBook({ id: "r4", title: "Senza Voto", authors: ["Autore Quattro"], rating: null, readAt: "2026-12-01" }),
      makeBook({ id: "r5", title: "Capolavoro", authors: ["Italo Calvino"], rating: 10, readAt: "2026-11-15", flair: ["Classico"] }),
      makeBook({ id: "t1", title: "Il deserto dei Tartari", authors: ["Dino Buzzati"], status: "to_read", rating: null, readAt: null }),
    ];

    expect(
      filterAndSortBooks(books, { status: "read", search: "", ratingFilter: "9-10", sortMode: "recent" }).map((b) => b.id),
    ).toEqual(["r1", "r5"]);

    expect(
      filterAndSortBooks(books, { status: "read", search: "", ratingFilter: "7-8", sortMode: "recent" }).map((b) => b.id),
    ).toEqual(["r2"]);

    expect(
      filterAndSortBooks(books, { status: "read", search: "", ratingFilter: "1-6", sortMode: "recent" }).map((b) => b.id),
    ).toEqual(["r3"]);

    expect(
      filterAndSortBooks(books, { status: "read", search: "", ratingFilter: "unrated", sortMode: "recent" }).map((b) => b.id),
    ).toEqual(["r4"]);

    expect(
      filterAndSortBooks(books, { status: "read", search: "", ratingFilter: "all", sortMode: "rating" }).map((b) => b.id),
    ).toEqual(["r5", "r1", "r2", "r3", "r4"]);

    expect(
      filterAndSortBooks(books, { status: "read", search: "", ratingFilter: "all", sortMode: "title" }).map((b) => b.id),
    ).toEqual(["r5", "r2", "r4", "r1", "r3"]);

    expect(
      filterAndSortBooks(books, { status: "read", search: "", ratingFilter: "all", sortMode: "recent", flairFilter: "narrativa" }).map((b) => b.id),
    ).toEqual(["r2", "r3"]);

    expect(
      filterAndSortBooks(books, { status: "to_read", search: "buzzati", ratingFilter: "9-10", sortMode: "rating" }).map((b) => b.id),
    ).toEqual(["t1"]);
  });

  test("normalizeGenre, getBookFlair, collectLibraryFlairs e resolveBookGallerySlots normalizzano in lettura", () => {
    expect(normalizeGenre("Fiction / Science Fiction")).toBe("fiction");
    expect(normalizeGenre("  Classici  ")).toBe("classici");
    expect(normalizeGenre("/")).toBe("");

    const b1 = makeBook({ id: "1", flair: ["Narrativa / Romanzo", "Sudcoreana"], categories: ["Altro"] });
    const b2 = makeBook({ id: "2", categories: ["Narrativa / Saggi", "narrativa"] });
    expect(getBookFlair(b1)).toEqual(["narrativa", "sudcoreana"]);
    expect(getBookFlair(b2)).toEqual(["narrativa"]);
    expect(collectLibraryFlairs([b1, b2], "read")).toEqual(["narrativa", "sudcoreana"]);

    const slots = resolveBookGallerySlots(
      makeBook({
        coverUrl: "/cover.jpg",
        gallery: [{ kind: "spine", url: "/spine.jpg" }],
      }),
    );
    expect(slots.map((s) => [s.kind, s.url])).toEqual([
      ["cover", "/cover.jpg"],
      ["spine", "/spine.jpg"],
      ["back", null],
    ]);
  });

  test("applyEditionToDraft scambia edizione, rimette la precedente tra le alternative e preserva sinossi/categorie", () => {
    const draft: BookUpsertPayload = {
      mode: "add",
      status: "read",
      rating: 9,
      readAt: "2026-12-09",
      notes: null,
      metadata: {
        externalId: "vol-1",
        isbn13: "9780000000001",
        title: "Solaris (Ed. A)",
        authors: ["Stanislaw Lem"],
        publishedYear: 2020,
        categories: ["Fantascienza"],
        description: "Sinossi originale",
        coverUrl: "https://books.google.com/a.jpg",
      },
      alternatives: [
        {
          externalId: "vol-2",
          isbn13: "9780000000002",
          title: "Solaris (Ed. B)",
          authors: ["Stanislaw Lem"],
          publishedYear: 2013,
          categories: [],
          description: null,
          coverUrl: "https://books.google.com/b.jpg",
        },
        {
          externalId: null,
          title: "Solaris (Ed. C)",
          authors: ["Stanislaw Lem"],
          publishedYear: 1998,
        },
      ],
    };

    const patched = applyEditionToDraft(draft, draft.alternatives![0]!);
    expect(patched.metadata.externalId).toBe("vol-2");
    expect(patched.metadata.title).toBe("Solaris (Ed. B)");
    expect(patched.metadata.description).toBe("Sinossi originale");
    expect(patched.metadata.categories).toEqual(["Fantascienza"]);
    expect(patched.alternatives?.map((a) => a.title)).toEqual([
      "Solaris (Ed. A)",
      "Solaris (Ed. C)",
    ]);

    const nextDraft: BookUpsertPayload = { ...draft, ...patched };
    const patchedNull = applyEditionToDraft(nextDraft, nextDraft.alternatives![1]!);
    expect(patchedNull.metadata.title).toBe("Solaris (Ed. C)");
    expect(patchedNull.alternatives?.map((a) => a.title)).toEqual([
      "Solaris (Ed. B)",
      "Solaris (Ed. A)",
    ]);
  });

  test("parseBookUpsertResult valida il risultato senza as any", () => {
    expect(parseBookUpsertResult(null)).toBeNull();
    expect(parseBookUpsertResult({ bookId: "b1", title: "Solaris", status: "invalid" })).toBeNull();
    expect(
      parseBookUpsertResult({ bookId: "b1", title: "Solaris", status: "read", rating: 9 }),
    ).toEqual({ bookId: "b1", title: "Solaris", status: "read", rating: 9 });
  });
});
