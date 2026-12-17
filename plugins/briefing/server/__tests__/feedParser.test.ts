import { describe, expect, test } from "bun:test";
import {
  cleanHtmlText,
  decodeEntities,
  normalizeUrl,
  parseFeed,
  parseFeedDate,
} from "../feedParser";
import {
  ATOM_FEED,
  DIRTY_FEED,
  GARBAGE,
  RSS_FEED,
  YOUTUBE_FEED,
} from "./fixtures";

describe("feedParser — normalizzazione RSS/Atom/YouTube", () => {
  test("RSS 2.0: titolo, link senza utm_*, sommario pulito, date", () => {
    const parsed = parseFeed(RSS_FEED, { baseUrl: "https://fixtures.test/rss.xml" });
    expect(parsed.format).toBe("rss");
    expect(parsed.title).toBe("Blog di prova");
    expect(parsed.items).toHaveLength(3);

    const [first, second, old] = parsed.items;
    expect(first).toMatchObject({
      guid: "rss-1",
      url: "https://example.com/blog/post-1?id=7",
      title: "Post uno & oltre",
      summary: "Testo forte con script & entità.",
    });
    expect(first?.publishedAt?.toISOString()).toBe(
      "2024-12-11T09:30:00.000Z",
    );

    expect(second).toMatchObject({
      guid: "rss-2",
      url: "https://example.com/blog/post-2",
      title: "Titolo <speciale>",
      summary: "Sommario html & altro",
    });
    // Data ISO senza fuso: si assume UTC, non l'ora locale del server.
    expect(second?.publishedAt?.toISOString()).toBe(
      "2024-12-11T08:00:00.000Z",
    );

    expect(old?.publishedAt?.toISOString()).toBe("2024-12-01T00:00:00.000Z");
  });

  test("Atom: sceglie il link alternate (non self), published prima di updated", () => {
    const parsed = parseFeed(ATOM_FEED, { baseUrl: "https://fixtures.test/atom.xml" });
    expect(parsed.format).toBe("atom");
    expect(parsed.items).toHaveLength(2);

    const [entry, old] = parsed.items;
    expect(entry).toMatchObject({
      guid: "tag:example.com,2024:atom-1",
      url: "https://example.com/atom/1?id=42",
      title: "Atom uno",
      summary: "Riepilogo link",
    });
    expect(entry?.publishedAt?.toISOString()).toBe(
      "2024-12-11T10:00:00.000Z",
    );
    expect(old?.url).toBe("https://example.com/atom/old");
  });

  test("YouTube XML: yt:videoId, media:description, link del video", () => {
    const parsed = parseFeed(YOUTUBE_FEED, {
      baseUrl: "https://fixtures.test/youtube.xml",
    });
    expect(parsed.format).toBe("atom");
    expect(parsed.title).toBe("Canale di prova");
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toMatchObject({
      guid: "yt:video:VID1",
      url: "https://www.youtube.com/watch?v=VID1",
      title: "Video titolo",
      summary: "Descrizione video con testo.",
    });
    expect(parsed.items[0]?.publishedAt?.toISOString()).toBe(
      "2024-12-11T11:00:00.000Z",
    );
  });

  test("feed sporco: CDATA, HTML/script nel sommario, data illeggibile, item senza link", () => {
    const parsed = parseFeed(DIRTY_FEED);
    expect(parsed.format).toBe("rss");
    expect(parsed.items).toHaveLength(2);

    const [dirty, noGuid] = parsed.items;
    expect(dirty?.guid).toBe("dirty-1");
    expect(dirty?.url).toBe("https://dirty.example/item?a=1");
    expect(dirty?.title).toContain("Titolo con");
    expect(dirty?.title).toContain("& robaccia");
    expect(dirty?.summary).toBe("Testo con e e spazi");
    expect(dirty?.summary).not.toContain("script");
    expect(dirty?.publishedAt).toBeNull();

    // Senza guid, l'URL normalizzato fa da identità.
    expect(noGuid?.guid).toBe("https://dirty.example/item-2");
    expect(noGuid?.title).toBe("Senza guid ma con link");

    // L'item senza link viene scartato (non c'è URL con cui leggere o deduplicare).
    expect(parsed.items.some((item) => item.guid === "dirty-no-link")).toBe(false);
  });

  test("documento che non è un feed → format unknown, nessun item", () => {
    expect(parseFeed(GARBAGE)).toEqual({ format: "unknown", title: "", items: [] });
  });
});

describe("feedParser — helper", () => {
  test("normalizeUrl toglie utm_* e fragment, tiene gli altri parametri", () => {
    expect(
      normalizeUrl(
        "https://example.com/a?utm_source=x&id=2&UTM_Medium=y&b=1#frag",
      ),
    ).toBe("https://example.com/a?id=2&b=1");
    expect(normalizeUrl("not a url")).toBeNull();
    expect(normalizeUrl("ftp://example.com/a")).toBeNull();
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("/relativo?utm_campaign=z", "https://example.com/feed")).toBe(
      "https://example.com/relativo",
    );
  });

  test("cleanHtmlText: via script/style/commenti/tag, entità decodificate, tetto 1200", () => {
    expect(
      cleanHtmlText(
        "<p>Uno <em>due</em></p><!-- c --><script>alert(1)</script><style>x{}</style>&nbsp;tre &amp; quattro",
      ),
    ).toBe("Uno due tre & quattro");
    expect(cleanHtmlText(null)).toBe("");
    const long = cleanHtmlText("a".repeat(1300));
    expect(long).toHaveLength(1201);
    expect(long.endsWith("…")).toBe(true);
    expect(decodeEntities("&lt;x&gt; &#39;ok&#39; &#x1F600;")).toBe("<x> 'ok' 😀");
  });

  test("parseFeedDate: RFC 2822 senza fuso = UTC, ISO senza fuso = UTC, sporche", () => {
    expect(parseFeedDate("Wed, 11 Dec 2024 09:00:00")?.toISOString()).toBe(
      "2024-12-11T09:00:00.000Z",
    );
    expect(parseFeedDate("2024-12-11 09:00:00")?.toISOString()).toBe(
      "2024-12-11T09:00:00.000Z",
    );
    expect(parseFeedDate("2024-12-11")?.toISOString()).toBe(
      "2024-12-11T00:00:00.000Z",
    );
    expect(parseFeedDate("2024-12-11T09:00:00+02:00")?.toISOString()).toBe(
      "2024-12-11T07:00:00.000Z",
    );
    expect(parseFeedDate("non una data")).toBeNull();
    expect(parseFeedDate("")).toBeNull();
    expect(parseFeedDate(undefined)).toBeNull();
  });
});
