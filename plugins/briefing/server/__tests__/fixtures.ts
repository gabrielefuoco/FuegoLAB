/**
 * Feed XML di fixture per i test del Briefing: nessuna rete, nessun file esterno.
 * Il "adesso" dei test è `NOW` (`2024-12-11T12:00:00Z`): le date sono scelte intorno a
 * quella per verificare la finestra di default (24h) e il cap (48h).
 */

export const NOW = new Date("2024-12-11T12:00:00.000Z");

export const RSS_FEED_URL = "https://fixtures.test/rss.xml";
export const ATOM_FEED_URL = "https://fixtures.test/atom.xml";
export const YOUTUBE_FEED_URL = "https://fixtures.test/youtube.xml";

export const RSS_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>Blog di prova</title>
    <link>https://example.com/</link>
    <description>Feed RSS di fixture</description>
    <item>
      <title>Post uno &amp; oltre</title>
      <link>https://example.com/blog/post-1?utm_source=newsletter&amp;utm_medium=email&amp;id=7#top</link>
      <guid isPermaLink="false">rss-1</guid>
      <description><![CDATA[<p>Testo <b>forte</b> con <script>alert(1)</script> script &amp; entità.</p>]]></description>
      <pubDate>Wed, 11 Dec 2024 09:30:00 GMT</pubDate>
    </item>
    <item>
      <title>Titolo &lt;speciale&gt;</title>
      <link>https://example.com/blog/post-2</link>
      <guid isPermaLink="false">rss-2</guid>
      <description>&lt;p&gt;Sommario &lt;em&gt;html&lt;/em&gt; &amp;amp; altro&lt;/p&gt;</description>
      <pubDate>2024-12-11 08:00:00</pubDate>
    </item>
    <item>
      <title>Vecchio post</title>
      <link>https://example.com/blog/old</link>
      <guid isPermaLink="false">rss-old</guid>
      <description>Fuori dalla finestra</description>
      <pubDate>Sun, 01 Dec 2024 00:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

export const ATOM_FEED = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom di prova</title>
  <link rel="self" href="https://example.com/atom/self"/>
  <updated>2024-12-11T11:00:00Z</updated>
  <entry>
    <id>tag:example.com,2024:atom-1</id>
    <title>Atom uno</title>
    <link rel="self" href="https://example.com/atom/self-1"/>
    <link rel="alternate" type="text/html" href="https://example.com/atom/1?utm_campaign=x&amp;id=42"/>
    <published>2024-12-11T10:00:00Z</published>
    <updated>2024-12-11T11:15:00Z</updated>
    <summary type="html">&lt;p&gt;Riepilogo &lt;a href="https://example.com"&gt;link&lt;/a&gt;&lt;/p&gt;</summary>
  </entry>
  <entry>
    <id>tag:example.com,2024:atom-old</id>
    <title>Atom vecchio</title>
    <link rel="alternate" href="https://example.com/atom/old"/>
    <published>2024-12-09T10:00:00Z</published>
    <summary>Sommario vecchio</summary>
  </entry>
</feed>`;

export const YOUTUBE_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <title>Canale di prova</title>
  <entry>
    <id>yt:video:VID1</id>
    <yt:videoId>VID1</yt:videoId>
    <title>Video titolo</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=VID1&amp;utm_source=rss"/>
    <published>2024-12-11T11:00:00+00:00</published>
    <updated>2024-12-11T11:05:00+00:00</updated>
    <media:group>
      <media:title>Video titolo</media:title>
      <media:description>Descrizione &lt;b&gt;video&lt;/b&gt; con &lt;script&gt;x&lt;/script&gt; testo.</media:description>
      <media:content url="https://www.youtube.com/v/VID1"/>
    </media:group>
  </entry>
</feed>`;

export const DIRTY_FEED = `<?xml version="1.0"?>
<!DOCTYPE rss>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>Feed sporco</title>
    <!-- commento -->
    <item>
      <title><![CDATA[Titolo con <b>tag</b> &amp; robaccia]]></title>
      <link>  https://dirty.example/item?a=1&amp;utm_source=spam  </link>
      <guid isPermaLink="false">dirty-1</guid>
      <description>Testo con <script>x</script> e <style>p{}</style> e &nbsp; spazi</description>
      <pubDate>non una data</pubDate>
    </item>
    <item>
      <title>Senza guid ma con link</title>
      <link>https://dirty.example/item-2</link>
      <description/>
    </item>
    <item>
      <title>Senza link, da scartare</title>
      <guid isPermaLink="false">dirty-no-link</guid>
      <description>Nessun URL</description>
    </item>
  </channel>
</rss>`;

export const GARBAGE = "questo non è xml né un feed";
