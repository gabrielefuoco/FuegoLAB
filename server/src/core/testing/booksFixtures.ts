import type { BookEditionCandidate } from "@personal-os/shared/books";
import type { GoogleVolume, FetchLike } from "@plugins/books/server/googleBooks";

export const PNG_MAGIC = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
export const JPEG_MAGIC = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
export const WEBP_MAGIC = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

export function makeFakeImageBytes(
  magic: Uint8Array,
  totalSize = 3500,
): ArrayBuffer {
  const out = new Uint8Array(new ArrayBuffer(totalSize));
  out.set(magic, 0);
  return out.buffer;
}

/** Placeholder PNG piccolo (< 2500 B) come restituito da Google Books (wE8_DwAAQBAJ). */
export const SMALL_PLACEHOLDER_PNG_BYTES = makeFakeImageBytes(PNG_MAGIC, 1269);
export const VALID_JPEG_BYTES = makeFakeImageBytes(JPEG_MAGIC, 4200);
export const VALID_PNG_BYTES = makeFakeImageBytes(PNG_MAGIC, 4500);
export const VALID_WEBP_BYTES = makeFakeImageBytes(WEBP_MAGIC, 4100);
export const SVG_XSS_TEXT =
  '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>';

/**
 * Risposte Google Books salvate dai casi reali misurati in docs/research/google-books.md:
 * includono voci senza copertina, senza ISBN, edizione inglese, Audio-eBook,
 * doppione ebook/cartaceo e guide/analisi.
 */
export const GOOGLE_BOOKS_FIXTURES: Record<string, GoogleVolume[]> = {
  // Caso 1: Il nome della rosa — #1 storico senza copertina/ISBN/sinossi vs #2 completo vs guida
  "Il nome della rosa": [
    {
      id: "adkHAQAAIAAJ",
      volumeInfo: {
        title: "Il nome della rosa",
        authors: ["Umberto Eco"],
        publishedDate: "1980",
        language: "it",
        // Nessuna copertina, nessun ISBN, nessuna sinossi
      },
    },
    {
      id: "analisi-nome-rosa",
      volumeInfo: {
        title: "Analisi del libro: Il nome della rosa",
        authors: ["Redazione"],
        publishedDate: "2021",
        description: "Riassunto e analisi del romanzo di Eco.",
        language: "it",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9788800000011" }],
        imageLinks: {
          thumbnail:
            "http://books.google.com/books/content?id=analisi-nome-rosa&printsec=frontcover&img=1&zoom=1&edge=curl",
        },
      },
    },
    {
      id: "5A_YDwAAQBAJ",
      volumeInfo: {
        title: "Il nome della rosa",
        authors: ["Umberto Eco"],
        publishedDate: "2020",
        description: "Edizione Bompiani con postille dell'autore.",
        categories: ["Fiction"],
        language: "it",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9788858786376" }],
        imageLinks: {
          thumbnail:
            "http://books.google.com/books/content?id=5A_YDwAAQBAJ&printsec=frontcover&img=1&zoom=1&edge=curl",
        },
      },
    },
  ],

  // Caso 2: L'amica geniale — Vol. 3 vs Vol. 1 vs guida
  "L'amica geniale": [
    {
      id: "TOcoCwAAQBAJ",
      volumeInfo: {
        title: "Storia di chi fugge e di chi resta",
        subtitle: "L'amica geniale Vol. 3",
        authors: ["Elena Ferrante"],
        publishedDate: "2013",
        description: "Terzo volume della quadrilogia.",
        language: "it",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9788866324485" }],
        imageLinks: {
          thumbnail:
            "https://books.google.com/books/content?id=TOcoCwAAQBAJ&printsec=frontcover&img=1&zoom=1",
        },
      },
    },
    {
      id: "analisi-amica-1",
      volumeInfo: {
        title: "Analisi del libro: L'amica geniale",
        authors: ["Guide Studio"],
        publishedDate: "2020",
        description: "Guida alla lettura.",
        language: "it",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9788800000022" }],
        imageLinks: {
          thumbnail:
            "https://books.google.com/books/content?id=analisi-amica-1&printsec=frontcover&img=1&zoom=1",
        },
      },
    },
    {
      id: "m9woCwAAQBAJ",
      volumeInfo: {
        title: "L'amica geniale",
        authors: ["Elena Ferrante"],
        publishedDate: "2011",
        description: "Primo volume della quadrilogia di Elena Ferrante.",
        categories: ["Fiction"],
        language: "it",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9788866320326" }],
        imageLinks: {
          thumbnail:
            "http://books.google.com/books/content?id=m9woCwAAQBAJ&printsec=frontcover&img=1&zoom=1&edge=curl",
        },
      },
    },
  ],

  // Caso 3: La coscienza di Zeno — Audio-eBook, doppione ebook/cartaceo, edizione cartacea
  "La coscienza di Zeno": [
    {
      id: "LopXAwAAQBAJ",
      volumeInfo: {
        title: "La coscienza di Zeno (Audio-eBook)",
        authors: ["Italo Svevo"],
        publishedDate: "2014",
        description: "Audiolibro integrale letto da il Narratore.",
        language: "it",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9788896529999" }],
        imageLinks: {
          thumbnail:
            "https://books.google.com/books/content?id=LopXAwAAQBAJ&printsec=frontcover&img=1&zoom=1",
        },
      },
    },
    {
      id: "zeno-ebook-dup",
      volumeInfo: {
        title: "La coscienza di Zeno",
        authors: ["Italo Svevo"],
        publishedDate: "2019",
        language: "it",
        // Doppione ebook senza sinossi né ISBN-13 ma con placeholder copertina
        imageLinks: {
          smallThumbnail:
            "https://books.google.com/books/content?id=wE8_DwAAQBAJ&printsec=frontcover&img=1&zoom=1",
        },
      },
    },
    {
      id: "KCPYWNxtDNcC",
      volumeInfo: {
        title: "La coscienza di Zeno",
        authors: ["Italo Svevo"],
        publishedDate: "2002",
        description: "Edizione Feltrinelli Universale Economica.",
        categories: ["Classics"],
        language: "it",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9788807820830" }],
        imageLinks: {
          thumbnail:
            "https://books.google.com/books/content?id=KCPYWNxtDNcC&printsec=frontcover&img=1&zoom=1",
        },
      },
    },
  ],

  // Caso 4: Solaris — edizione mal taggata "en" senza copertina + edizione IT completa
  Solaris: [
    {
      id: "FTM6PgAACAAJ",
      volumeInfo: {
        title: "Solaris",
        authors: ["Stanislaw Lem"],
        publishedDate: "1982",
        language: "en",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9788804218487" }],
      },
    },
    {
      id: "F9_zDwAAQBAJ",
      volumeInfo: {
        title: "Solaris",
        authors: ["Stanislaw Lem"],
        publishedDate: "2019",
        description: "Traduzione integrale dal polacco per Sellerio.",
        categories: ["Science Fiction"],
        language: "it",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9788838939037" }],
        imageLinks: {
          thumbnail:
            "https://books.google.com/books/content?id=F9_zDwAAQBAJ&printsec=frontcover&img=1&zoom=1",
        },
      },
    },
  ],

  // Caso 5: Norwegian Wood — edizione inglese vs edizione Einaudi italiana
  "Norwegian Wood": [
    {
      id: "kd1XlWVAIWQC",
      volumeInfo: {
        title: "Norwegian Wood",
        authors: ["Haruki Murakami"],
        publishedDate: "2011",
        description: "English edition (Vintage/Random House).",
        language: "en",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9781448103706" }],
        imageLinks: {
          thumbnail:
            "https://books.google.com/books/content?id=kd1XlWVAIWQC&printsec=frontcover&img=1&zoom=1",
        },
      },
    },
    {
      id: "HU5O_l8XGyMC",
      volumeInfo: {
        title: "Norwegian Wood",
        subtitle: "Tokyo Blues",
        authors: ["Haruki Murakami"],
        publishedDate: "2013",
        description: "Edizione italiana Einaudi.",
        language: "it",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9788806216498" }],
        imageLinks: {
          thumbnail:
            "https://books.google.com/books/content?id=HU5O_l8XGyMC&printsec=frontcover&img=1&zoom=1",
        },
      },
    },
  ],

  // Caso 6: Dune — nessuna edizione IT in stadio 1, solo inglese in stadio 2
  Dune: [
    {
      id: "T2qR0QEACAAJ",
      volumeInfo: {
        title: "Frank Herbert's Dune Saga 6-Book Boxed Set",
        authors: ["Frank Herbert"],
        publishedDate: "2020",
        description: "Complete boxed set in English.",
        language: "en",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "9798999245458" }],
        imageLinks: {
          thumbnail:
            "https://books.google.com/books/content?id=T2qR0QEACAAJ&printsec=frontcover&img=1&zoom=1",
        },
      },
    },
  ],
};

export const SOLARIS_CANDIDATE: BookEditionCandidate = {
  externalId: "F9_zDwAAQBAJ",
  isbn13: "9788838939037",
  title: "Solaris",
  authors: ["Stanislaw Lem"],
  publishedYear: 2019,
  categories: ["Science Fiction"],
  description: "Traduzione integrale dal polacco per Sellerio.",
  coverUrl:
    "https://books.google.com/books/content?id=F9_zDwAAQBAJ&printsec=frontcover&img=1&zoom=2",
};

/**
 * Crea un `fetchImpl` deterministico per Google Books + CDN copertine usando le fixture salvate.
 * Riproduce il filtraggio di base per `langRestrict=it` così da testare il fallback a stadio 2.
 */
export function createGoogleBooksFixtureFetch(): FetchLike {
  return async (input) => {
    const url = new URL(typeof input === "string" ? input : input.toString());

    if (
      url.hostname === "www.googleapis.com" &&
      url.pathname === "/books/v1/volumes"
    ) {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const langRestrict = url.searchParams.get("langRestrict");

      let matched: GoogleVolume[] = [];
      for (const [key, volumes] of Object.entries(GOOGLE_BOOKS_FIXTURES)) {
        if (q.includes(key.toLowerCase())) {
          matched = volumes;
          break;
        }
      }

      if (langRestrict) {
        matched = matched.filter(
          (v) => v.volumeInfo?.language?.toLowerCase() === langRestrict.toLowerCase(),
        );
      }

      return new Response(JSON.stringify({ items: matched }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (
      url.hostname === "books.google.com" &&
      url.pathname === "/books/content"
    ) {
      const id = url.searchParams.get("id") ?? "";
      if (id === "wE8_DwAAQBAJ") {
        // Placeholder piccolo con Cache-Control max-age=30
        return new Response(SMALL_PLACEHOLDER_PNG_BYTES, {
          status: 200,
          headers: {
            "content-type": "image/png",
            "cache-control": "private, max-age=30",
          },
        });
      }
      return new Response(VALID_JPEG_BYTES, {
        status: 200,
        headers: {
          "content-type": "image/jpeg",
          "cache-control": "private, max-age=86400",
        },
      });
    }

    return new Response("Not Found", { status: 404 });
  };
}
