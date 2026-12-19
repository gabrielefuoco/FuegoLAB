/**
 * Cookie jar Netscape derivato dal segreto d'istanza `session`.
 *
 * Lo stesso payload gia' validato per `ytm` (`parseYtmSessionSecret`) contiene
 * l'header `cookie` di Google/YouTube. `yt-dlp` vuole un file in formato Netscape:
 * qui si converte, senza mai scrivere il valore nei log o nei messaggi d'errore.
 *
 * Il file temporaneo lo materializza `ytdlp.ts` (0600, nella cartella privata
 * dell'istanza, cancellato in `finally`); questo modulo e' puro e testabile.
 */

export interface CookiePair {
  name: string;
  value: string;
}

const COOKIE_NAME_RE = /^[A-Za-z0-9_.\-]+$/;
const YOUTUBE_COOKIE_DOMAIN = ".youtube.com";
const YOUTUBE_COOKIE_EXPIRATION = "2147483647";

/** Divide l'header `Cookie` in coppie nome=valore, scartando quelle non valide. */
export function parseCookieHeader(cookieHeader: string): CookiePair[] {
  const pairs: CookiePair[] = [];
  const seen = new Set<string>();
  for (const rawPart of cookieHeader.split(";")) {
    const part = rawPart.trim();
    if (!part) continue;
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!name || !COOKIE_NAME_RE.test(name)) continue;
    if (!value || /[\r\n\t]/.test(value)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    pairs.push({ name, value });
  }
  return pairs;
}

/**
 * Formato Netscape accettato da `yt-dlp --cookies`: dominio `.youtube.com`,
 * include-subdomains TRUE, path `/`, secure TRUE, scadenza lontana.
 */
export function buildYoutubeCookieJar(cookieHeader: string): string {
  const pairs = parseCookieHeader(cookieHeader);
  const lines = [
    "# Netscape HTTP Cookie File",
    "# Generato da FuegoLAB Media per yt-dlp: non condividere.",
  ];
  for (const { name, value } of pairs) {
    lines.push(
      [
        YOUTUBE_COOKIE_DOMAIN,
        "TRUE",
        "/",
        "TRUE",
        YOUTUBE_COOKIE_EXPIRATION,
        name,
        value,
      ].join("\t"),
    );
  }
  return `${lines.join("\n")}\n`;
}
